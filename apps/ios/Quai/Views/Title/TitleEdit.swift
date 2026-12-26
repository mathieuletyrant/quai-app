import SwiftUI

typealias EditChoices = Components.Schemas.EditChoices
typealias EditTitle = Components.Schemas.EditTitle
typealias SeriesType = Components.Schemas.SeriesType

extension SeriesType {
    /// Sonarr's three, in its order.
    static let all: [SeriesType] = [.standard, .daily, .anime]

    /// Sonarr's own names.
    var label: String {
        switch self {
        case .standard: String(localized: "Standard")
        case .daily: String(localized: "Daily")
        case .anime: String(localized: "Anime")
        }
    }
}

extension EditChoices {
    /// What a row says of a title whose profile or folder is none of those Radarr or Sonarr lists.
    static let other = String(localized: "Other")

    func profileName(_ id: Int?) -> String { profiles.first { $0.id == id }?.name ?? Self.other }

    func folderName(_ path: String?) -> String { path ?? Self.other }

    func tagLabel(_ id: Int) -> String { tags.first { $0.id == id }?.label ?? "" }

    /// As the title stands once this edit is written: what its rows show while Radarr or Sonarr is asked.
    func applying(_ edit: EditTitle?) -> EditChoices {
        var applied = self
        if let profile = edit?.qualityProfileId { applied.qualityProfileId = profile }
        if let folder = edit?.rootFolderPath { applied.rootFolderPath = folder }
        if let type = edit?.seriesType { applied.seriesType = type }
        if let tags = edit?.tags { applied.tagIds = tags }
        return applied
    }

    /// What picking a profile, a folder or a series type changes; nil for the one the title has.
    func change(profile: Int?) -> EditTitle? {
        guard let profile, profile != qualityProfileId else { return nil }
        return EditTitle(qualityProfileId: profile)
    }

    func change(folder: String?) -> EditTitle? {
        guard let folder, folder != rootFolderPath else { return nil }
        return EditTitle(rootFolderPath: folder)
    }

    func change(seriesType: SeriesType?) -> EditTitle? {
        guard let seriesType, seriesType != self.seriesType else { return nil }
        return EditTitle(seriesType: seriesType)
    }

    /// All the tags the title keeps; nil for those it has, in any order.
    func change(tags: [Int]) -> EditTitle? {
        Set(tags) == Set(tagIds) ? nil : EditTitle(tags: tags.sorted())
    }
}

/// Edit (GLOSSARY) among a title's facts: its quality profile, its folder, a series' type and its tags, each picked
/// in place and written at once. A new folder moves the title's files, so that one is confirmed first.
struct TitleEditRows: View {
    let title: String
    /// As Radarr or Sonarr says.
    let choices: EditChoices
    /// What is being written while the service is asked; nil otherwise.
    let writing: EditTitle?
    let edit: (EditTitle) -> Void
    /// The folder picked, until the move is confirmed.
    @State private var movingTo: String?

    /// As Radarr or Sonarr says, with what is being written.
    private var shown: EditChoices { choices.applying(writing) }

    var body: some View {
        if !choices.profiles.isEmpty {
            MenuPickerRow(
                title: String(localized: "Quality profile"),
                selection: Binding(get: { shown.qualityProfileId }, set: { picked in
                    if let change = choices.change(profile: picked) { edit(change) }
                }),
                options: choices.profiles.map { Optional($0.id) }, label: choices.profileName
            )
            .disabled(writing != nil)
            .accessibilityIdentifier("edit-quality-profile")
        }
        if !choices.folders.isEmpty {
            MenuPickerRow(
                title: String(localized: "Folder"),
                selection: Binding(get: { shown.rootFolderPath }, set: { picked in
                    // Once its menu has closed: a dialog asked for while it closes can be dropped.
                    if choices.change(folder: picked) != nil { Task { movingTo = picked } }
                }),
                options: choices.folders.map(Optional.some), label: choices.folderName
            )
            .disabled(writing != nil)
            .accessibilityIdentifier("edit-folder")
            .confirmationDialog(
                "Move \(title) to \(movingTo ?? "")?",
                isPresented: Binding(get: { movingTo != nil }, set: { if !$0 { movingTo = nil } }),
                titleVisibility: .visible, presenting: movingTo
            ) { folder in
                Button("Move its files") {
                    if let change = choices.change(folder: folder) { edit(change) }
                }
            }
        }
        if choices.seriesType != nil {
            MenuPickerRow(
                title: String(localized: "Series type"),
                selection: Binding(get: { shown.seriesType }, set: { picked in
                    if let change = choices.change(seriesType: picked) { edit(change) }
                }),
                options: SeriesType.all.map(Optional.some)
            ) { $0?.label ?? "" }
                .disabled(writing != nil)
                .accessibilityIdentifier("edit-series-type")
        }
        if !choices.tags.isEmpty {
            MenuMultiPickerRow(
                title: String(localized: "Tags"),
                selection: Binding(get: { shown.tagIds }, set: { picked in
                    if let change = choices.change(tags: picked) { edit(change) }
                }),
                options: choices.tags.map(\.id), label: choices.tagLabel
            )
            .disabled(writing != nil)
            .accessibilityIdentifier("edit-tags")
        }
    }
}
