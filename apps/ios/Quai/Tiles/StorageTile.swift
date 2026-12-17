import SwiftUI

/// The fullest media disk, as the Storage tile reads it.
struct DiskReading: Equatable {
    let freeBytes: Double
    let totalBytes: Double

    init(_ disk: Components.Schemas.DiskSpace) {
        freeBytes = disk.freeBytes
        totalBytes = disk.totalBytes
    }

    var usedShare: Double { totalBytes > 0 ? 1 - freeBytes / totalBytes : 0 }

    /// "793 GB"
    var free: String { Format.bytes(freeBytes) }

    /// "free of 1.96 TB"
    var ofTotal: String { "free of \(Format.bytes(totalBytes))" }
}

extension Components.Schemas.Storage {
    /// The fullest disk as just read, for the Home's tile; nil when a service didn't answer (its
    /// disks show their last reading) or there is no disk.
    var fullestNow: Components.Schemas.DiskSpace? {
        guard unavailable.isEmpty, let fullest = disks.first else { return nil }
        return .init(freeBytes: fullest.freeBytes, totalBytes: fullest.totalBytes)
    }
}

/// The fullest media disk: large, on one line, the free space and a bar that fills up; small, the
/// free space in large over its bar. Opens Storage.
struct StorageTile: View {
    let reading: DiskReading
    /// The Low disk space alert is going on.
    var isLow = false
    var small = false
    /// Large, its own tile; unframed, the top of one that holds Free up space's line under it.
    var framed = true

    private var color: Color { isLow ? Palette.toFix : Palette.storage }

    var body: some View {
        if small { smallBody } else { largeBody }
    }

    private var smallBody: some View {
        SquareTile {
            TileHeader(title: "Storage", systemImage: "internaldrive.fill", color: color)
            Spacer(minLength: 8)
            Text(reading.free)
                .font(TileFont.reading)
                .monospacedDigit()
                .foregroundStyle(isLow ? Palette.toFix : TileInk.text)
                .rolls(with: reading.free)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            TileCaption(text: reading.ofTotal)
            TileDrawing { ProgressBar(value: reading.usedShare * $0, color: color) }
                .padding(.top, 10)
                .accessibilityHidden(true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityHint("Opens Storage: the disks over time")
    }

    @ViewBuilder private var largeBody: some View {
        if framed {
            Tile { largeContent }
                .contentShape(RoundedRectangle(cornerRadius: Metrics.tileRadius, style: .continuous))
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens Storage: the disks over time")
        } else {
            VStack(alignment: .leading, spacing: 10) { largeContent }
                .padding(.horizontal, Metrics.tilePadding)
                .padding(.top, Metrics.tilePadding)
                .padding(.bottom, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
                .accessibilityHint("Opens Storage: the disks over time")
        }
    }

    @ViewBuilder private var largeContent: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Image(systemName: "internaldrive.fill")
                .font(TileFont.symbol)
                .foregroundStyle(color)
            Text(reading.free)
                .font(TileFont.value)
                .monospacedDigit()
                .foregroundStyle(isLow ? Palette.toFix : TileInk.text)
                .rolls(with: reading.free)
                .fixedSize()
            TileCaption(text: reading.ofTotal)
            Spacer(minLength: 8)
            TileChevron()
        }
        TileDrawing { ProgressBar(value: reading.usedShare * $0, color: color) }
            .accessibilityHidden(true)
    }
}

/// The large Storage tile's line while anything only seeds: what comes back, opening Free up space.
/// Orange with the tile while the disk is low.
struct FreeUpSpaceLine: View {
    let list: Components.Schemas.SeedingOnly
    var isLow = false
    let open: () -> Void

    private var color: Color { isLow ? Palette.toFix : Palette.storage }

    var body: some View {
        Button(action: open) {
            HStack(spacing: 8) {
                Image(systemName: "arrow.up.circle")
                    .font(TileFont.symbol)
                    .foregroundStyle(color)
                TitleAndValue(spacing: 8) {
                    Text("\(Text(Format.bytes(list.sizeBytes)).fontWeight(.semibold).foregroundStyle(color)) to win back · \(list.titlesText)")
                        .font(TileFont.caption)
                        .monospacedDigit()
                        .foregroundStyle(TileInk.muted)
                        .oneLineUnlessLarge()
                        .minimumScaleFactor(0.8)
                } value: {
                    Text("Free up space")
                        .font(TileFont.captionEmphasized)
                        .foregroundStyle(color)
                }
            }
            .padding(.horizontal, Metrics.tilePadding)
            .padding(.top, 12)
            .padding(.bottom, 14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(TileButtonStyle(isPart: true))
        .accessibilityHint("Opens Free up space")
    }
}
