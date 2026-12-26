import SwiftUI

/// What a list of the Library's titles opened over its screen: a title's page, Delete's
/// confirmation for the one a long press chose, or why its trailer didn't play.
struct TitleOpening {
    var selected: LibraryItem?
    var toDelete: TitleToDelete?
    var trailerFailure: String?
}

extension View {
    /// What `LibraryTitles` opens, over this view: on the screen, not on the titles, so that it stays
    /// once the title it is about has left them (the last one wanted, deleted).
    func titleOpening(_ opening: Binding<TitleOpening>) -> some View {
        sheet(item: opening.selected) { item in
            TitleSheet { TitleDetailView(item: item) }
                .titleSheetSize()
        }
        .deleteTitleSheet(opening.toDelete)
        .failureAlert(String(localized: "No trailer to watch"), failure: opening.trailerFailure)
    }
}

/// Titles of the Library as this iPhone shows them (posters, small posters or cards, with the
/// poster facts chosen): each opens its page, with its long press. The Library's own, and a Home tile's.
struct LibraryTitles: View {
    let titles: [LibraryItem]
    /// What is said under a title in place of its year, by its id: when it was downloaded.
    var captions: [LibraryItem.ID: String] = [:]
    /// Room on the right for the A to Z index.
    var indexed = false
    @Binding var opening: TitleOpening
    /// Before anything opens: the Library's search puts its keyboard away.
    var willOpen: () -> Void = {}
    @AppStorage(LibraryLayout.storageKey) private var layout = LibraryLayout.posters
    @AppStorage(PosterFacts.storageKey) private var posterFacts = PosterFacts()

    var body: some View {
        switch layout {
        case .posters:
            grid(TitleColumns.posters, spacing: 14) { PosterCell(item: $0, facts: posterFacts, caption: captions[$0.id]) }
        case .smallPosters:
            grid(TitleColumns.smallPosters, spacing: TitleColumns.smallPosterSpacing) { SmallPosterCell(item: $0, facts: posterFacts, caption: captions[$0.id]) }
        case .list:
            grid(TitleColumns.cards, spacing: Metrics.tileSpacing) { LibraryCard(item: $0, caption: captions[$0.id]) }
        }
    }

    private func grid(_ columns: [GridItem], spacing: CGFloat, cell: @escaping (LibraryItem) -> some View) -> some View {
        LazyVGrid(columns: columns, alignment: .leading, spacing: spacing) {
            ForEach(titles) { item in
                Button { open(item) } label: { cell(item) }
                    .buttonStyle(.plain)
                    .contextMenu { menu(for: item) }
                    .id(item.id)
                    .accessibilityIdentifier("title-\(item.id)")
            }
        }
        .padding(.top, 4)
        .padding(.trailing, indexed ? 14 : 0)
    }

    private func open(_ item: LibraryItem) {
        willOpen()
        opening.selected = item
    }

    private func menu(for item: LibraryItem) -> some View {
        LibraryItemMenu(
            item: item,
            trailerFailed: { opening.trailerFailure = $0 },
            delete: {
                willOpen()
                opening.toDelete = TitleToDelete(id: item.id, title: item.title)
            }
        )
    }
}
