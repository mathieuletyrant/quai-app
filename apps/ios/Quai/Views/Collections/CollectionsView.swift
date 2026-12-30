import SwiftUI

/// The home's collections with a movie missing, opened from the Collections tile (GLOSSARY: Collection): the one whose
/// missing movie came out last first. A tap opens the collection, to add or request what it misses.
struct CollectionsView: View {
    @Environment(Connection.self) private var connection
    @State private var opened: CollectionRef?

    private var collections: [IncompleteCollection] { connection.collections?.items ?? [] }

    var body: some View {
        Screen {
            ScreenHeader(title: HomeTile.collections.title)
        } content: {
            ReadStates(\.collections, failing: String(localized: "Can't load the collections"), isEmpty: collections.isEmpty) {
                if connection.collections?.status == .unavailable {
                    ScreenNote(String(localized: "Not up to date: Radarr or Seerr didn't answer."))
                }
            } empty: {
                if connection.collections?.status == .ok {
                    MessageTile(
                        title: String(localized: "All complete"), message: String(localized: "No collection misses a movie."),
                        systemImage: "checkmark.circle.fill", color: Palette.ok
                    )
                }
            }
            LazyVStack(spacing: Metrics.tileSpacing) {
                ForEach(collections) { collection in
                    Button { opened = collection.ref } label: { row(collection) }
                        .buttonStyle(.plain)
                }
            }
        }
        .refreshable { await connection.loadCollections(now: true) }
        .collectionSheet($opened)
    }

    private func row(_ collection: IncompleteCollection) -> some View {
        Card {
            HStack(spacing: 14) {
                Poster(url: PosterSize.small.url(collection.posterUrl), title: collection.missing, cornerRadius: 10)
                    .frame(width: 60)
                VStack(alignment: .leading, spacing: 9) {
                    VStack(alignment: .leading, spacing: 2) {
                        CollectionHeading(collection: collection)
                        HStack(spacing: 7) {
                            Text(collection.missing)
                                .font(QuaiFont.caption)
                                .foregroundStyle(Palette.secondaryText)
                                .lineLimit(1)
                            if collection.isNew { NewMovieMark().fixedSize() }
                        }
                    }
                    CollectionBar(collection: collection)
                }
            }
        }
        .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

private struct CollectionSheet: ViewModifier {
    @Environment(Connection.self) private var connection
    @Binding var opened: CollectionRef?

    func body(content: Content) -> some View {
        content.sheet(item: $opened) {
            // What was just added or requested there is no longer missing.
            Task { await connection.loadCollections() }
        } content: { collection in
            TitleSheet(showsBar: true) { CollectionView(collection: collection) { opened = nil } }
                .presentationSizing(.page)
        }
    }
}

extension View {
    /// Opens a collection over this screen.
    func collectionSheet(_ opened: Binding<CollectionRef?>) -> some View { modifier(CollectionSheet(opened: opened)) }
}
