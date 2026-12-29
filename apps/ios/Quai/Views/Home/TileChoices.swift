import SwiftUI

/// One thing a tile can show or not, in its menu under Show (GLOSSARY: Home tiles): a measure of the
/// Machine tile, a tracker of the Trackers tile.
struct TileChoice: Identifiable, Equatable {
    /// The name the iPhone's preferences keep it by (`notShown`).
    let id: String
    let name: String
}

extension Sequence {
    /// Without those the iPhone took off, by name. All of them when it would leave none: what it kept is gone from
    /// the home, and a tile is never empty.
    func chosen(without notShown: Set<String>, by name: (Element) -> String) -> [Element] {
        let kept = filter { !notShown.contains(name($0)) }
        return kept.isEmpty ? Array(self) : kept
    }
}

extension Components.Schemas.Trackers {
    /// What the Trackers tile can show in this view: a line each, in its order.
    func tileChoices(_ shownAs: TrackersShownAs) -> [TileChoice] {
        tileShowsDownloads(shownAs)
            ? entries.map { TileChoice(id: $0.id, name: $0.name) }
            : rows.map { TileChoice(id: $0.id, name: $0.name) }
    }

    /// The trackers the tile shows in this view, without those the iPhone took off it.
    func onTile(_ shownAs: TrackersShownAs, without notShown: Set<String>) -> Self {
        let kept = Set(tileChoices(shownAs).chosen(without: notShown, by: \.id).map(\.id))
        var shown = self
        shown.trackers = trackers.filter { kept.contains(TrackerEntry.tracker($0).id) }
        shown.otherIndexers = otherIndexers?.filter { kept.contains(TrackerEntry.indexer($0).id) }
        return shown
    }
}

/// The menu's Show: each thing the tile can show, checked while it does. The last one stays: a tile with nothing is removed.
struct TileChoicesMenu: View {
    let choices: [TileChoice]
    let shown: Set<String>
    let toggle: (String) -> Void

    var body: some View {
        if choices.count > 1 {
            Section("Show") {
                ForEach(choices) { choice in
                    Toggle(choice.name, isOn: Binding(get: { shown.contains(choice.id) }, set: { _ in toggle(choice.id) }))
                        .disabled(shown == [choice.id])
                }
            }
        }
    }
}
