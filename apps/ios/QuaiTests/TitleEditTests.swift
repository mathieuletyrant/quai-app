import Foundation
import Testing
@testable import Quai

/// Edit on the Title page: a title's quality profile, folder, series type and tags.
struct TitleEditTests {
    private let choices = EditChoices(
        profiles: [.init(id: 4, name: "HD-1080p"), .init(id: 6, name: "Ultra-HD")],
        folders: ["/tv", "/anime"],
        qualityProfileId: 4,
        rootFolderPath: "/tv",
        seriesType: .standard,
        tags: [.init(id: 1, label: "fr"), .init(id: 2, label: "kids")],
        tagIds: [2]
    )

    private func detail(_ fields: String) throws -> TitleDetail {
        try JSONDecoder().decode(TitleDetail.self, from: Data(#"{"id":"movie:48","searchable":false\#(fields)}"#.utf8))
    }

    /// A movie has no series type; a Quai Home older than Edit sends none of it, and the page shows no row.
    @Test func itIsReadFromTheTitlesPageAndMissingFromAnOlderQuaiHome() throws {
        let movie = try detail(#","edit":{"profiles":[{"id":4,"name":"HD-1080p"}],"folders":["/movies"],"qualityProfileId":4,"rootFolderPath":"/movies","tags":[],"tagIds":[]}"#)
        #expect(movie.edit?.qualityProfileId == 4)
        #expect(movie.edit?.seriesType == nil)
        #expect(try detail("").edit == nil)
    }

    @Test func aRowNamesWhatTheTitleHas() {
        #expect(choices.profileName(4) == "HD-1080p")
        #expect(choices.folderName("/tv") == "/tv")
        #expect(choices.tagLabel(2) == "kids")
        #expect(SeriesType.all.map(\.label) == ["Standard", "Daily", "Anime"])
        // A profile or a folder that is none of those Radarr or Sonarr lists.
        #expect(choices.profileName(nil) == "Other")
        #expect(choices.profileName(9) == "Other")
        #expect(choices.folderName(nil) == "Other")
    }

    /// Only what is picked is written; what the title has already, nothing.
    @Test func aPickChangesThatAlone() {
        #expect(choices.change(profile: 6) == EditTitle(qualityProfileId: 6))
        #expect(choices.change(folder: "/anime") == EditTitle(rootFolderPath: "/anime"))
        #expect(choices.change(seriesType: .anime) == EditTitle(seriesType: .anime))
        #expect(choices.change(profile: 4) == nil)
        #expect(choices.change(folder: "/tv") == nil)
        #expect(choices.change(seriesType: .standard) == nil)
        #expect(choices.change(profile: nil) == nil)
        #expect(choices.change(folder: nil) == nil)
        #expect(choices.change(seriesType: nil) == nil)
    }

    /// The tags sent are all the title keeps: one more, one fewer, none at all.
    @Test func tagsAreSentWhole() {
        #expect(choices.change(tags: [2, 1]) == EditTitle(tags: [1, 2]))
        #expect(choices.change(tags: []) == EditTitle(tags: []))
        #expect(choices.change(tags: [2]) == nil)
    }

    /// While Radarr or Sonarr is asked, the rows show what is being written.
    @Test func theRowsShowWhatIsBeingWritten() {
        #expect(choices.applying(nil) == choices)
        #expect(choices.applying(EditTitle(qualityProfileId: 6)).qualityProfileId == 6)
        #expect(choices.applying(EditTitle(rootFolderPath: "/anime")).rootFolderPath == "/anime")
        #expect(choices.applying(EditTitle(seriesType: .daily)).seriesType == .daily)
        #expect(choices.applying(EditTitle(tags: [])).tagIds.isEmpty)
        // The rest as it is.
        #expect(choices.applying(EditTitle(qualityProfileId: 6)).tagIds == [2])
    }
}
