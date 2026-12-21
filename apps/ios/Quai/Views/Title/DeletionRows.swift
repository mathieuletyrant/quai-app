import SwiftUI

/// A torrent of the title to delete: what it would lose, its ratio and its seed time, on the right.
struct DeletionTorrentRow: View {
    let torrent: SeedingTorrent

    var body: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(torrent.name)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                    // Whole: the season, or the pack, is in the middle of it.
                    .fixedSize(horizontal: false, vertical: true)
                if let tracker = torrent.tracker {
                    Text(tracker).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText).lineLimit(1)
                }
            }
            Spacer(minLength: 0)
            VStack(alignment: .trailing, spacing: 2) {
                Text("ratio \(Format.ratio(torrent.ratio))")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                if let seconds = torrent.seedingSeconds {
                    Text(Format.duration(seconds)).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                }
            }
            .monospacedDigit()
            .fixedSize()
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .rowHeight(56)
        .accessibilityElement(children: .combine)
    }
}

/// One of the two ways to delete a title that seeds, with the space it gives back when Quai is sure.
struct DeletionChoice: View {
    let label: String
    let note: String
    let symbol: String
    let back: String?
    /// Red: nothing of the title is left. The other choice leaves its torrents their files.
    var deletesAll = false
    let act: () -> Void

    var body: some View {
        Button(role: .destructive, action: act) {
            HStack(spacing: 12) {
                Image(systemName: symbol)
                    .font(.system(size: 15, weight: .semibold))
                    .frame(width: 34, height: 34)
                    .background(deletesAll ? Palette.inkOnDeep.opacity(0.2) : Palette.raised, in: Circle())
                VStack(alignment: .leading, spacing: 2) {
                    Text(label).font(.system(.subheadline, weight: .semibold))
                    Text(note).font(QuaiFont.caption)
                }
                Spacer(minLength: 0)
                if let back {
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(back).font(.system(.subheadline, weight: .semibold))
                        Text("back").font(QuaiFont.caption)
                    }
                    .monospacedDigit()
                    .fixedSize()
                }
            }
            .padding(.horizontal, 14)
            .rowHeight(64)
            .foregroundStyle(deletesAll ? Palette.inkOnDeep : Palette.primaryText)
            .background(deletesAll ? Palette.alert : Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}
