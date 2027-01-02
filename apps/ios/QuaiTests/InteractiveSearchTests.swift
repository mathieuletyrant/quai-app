import Foundation
import Testing
@testable import Quai

/// An interactive search: what it says it left out, what it asks before a grab, and what it isn't offered for again.
struct InteractiveSearchTests {
    private func read<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    private func releases(_ more: String = "") throws -> Releases {
        try read(Releases.self, #"""
        {"items":[
          {"guid":"one","indexerId":1,"indexer":"Aurora","title":"One","sizeBytes":1,"protocol":"torrent","quality":"WEBDL-1080p",
           "languages":[],"ageHours":1,"rejected":false,"rejections":[]},
          {"guid":"two","indexerId":2,"indexer":"Aurora","title":"Two","sizeBytes":1,"protocol":"torrent","quality":"WEBDL-720p",
           "languages":[],"ageHours":1,"rejected":true,"rejections":["Not wanted in profile","Too small"]},
          {"guid":"three","indexerId":2,"indexer":"Aurora","title":"Three","sizeBytes":1,"protocol":"torrent","quality":"WEBDL-720p",
           "languages":[],"ageHours":1,"rejected":true,"rejections":[]}
        ]\#(more)}
        """#)
    }

    @Test func thePacksLeftOutAreCounted() throws {
        #expect(try releases(#","packsLeftOut":3"#).packsNotice?.title == "3 packs left out")
        #expect(try releases(#","packsLeftOut":1"#).packsNotice?.reason == "It also holds other episodes, which aren't missing.")
        #expect(try releases(#","packsLeftOut":0"#).packsNotice == nil)
        // A Quai Home that doesn't count them.
        #expect(try releases().packsNotice == nil)
    }

    @Test func aGrabAsksOnceWhateverTheReasons() throws {
        let free = try releases(#","downloading":false"#)
        #expect(free.question(grabbing: free.items[0], from: "Radarr") == nil)
        #expect(free.question(grabbing: free.items[1], from: "Radarr") == "Radarr rejected it: Not wanted in profile · Too small")
        #expect(free.question(grabbing: free.items[2], from: "Radarr") == "Radarr rejected it")
        let busy = try releases(#","downloading":true"#)
        #expect(busy.question(grabbing: busy.items[0], from: "Sonarr") == "Sonarr is already downloading one.")
        #expect(busy.question(grabbing: busy.items[1], from: "Sonarr")
            == "Sonarr is already downloading one.\nSonarr rejected it: Not wanted in profile · Too small")
        // For a title that has its file: every release asks, a rejected one with why.
        let replacing = try releases(#","downloading":false,"replaces":true"#)
        #expect(replacing.question(grabbing: replacing.items[0], from: "Radarr") == "It replaces the file on disk.")
        #expect(replacing.question(grabbing: replacing.items[2], from: "Radarr") == "It replaces the file on disk.\nRadarr rejected it")
        // The queue didn't answer, or an older Quai Home: only the rejection asks.
        let unknown = try releases()
        #expect(unknown.question(grabbing: unknown.items[0], from: "Radarr") == nil)
    }

    /// Only what was asked about may replace a file: one that arrived since the search stays.
    @Test func aGrabReplacesAFileOnlyWhenItSaysSo() throws {
        let release = try releases().items[0]
        #expect(release.grab(replacing: true).replace == true)
        #expect(release.grab(replacing: false).replace == nil)
        #expect(release.grab(replacing: true).guid == "one")
    }

    /// A series that misses S01E02, S02E01 and S02E02; S02E03 is to air.
    private func series() throws -> TitleDetail {
        func episode(_ season: Int, _ number: Int, onDisk: Bool = false) -> String {
            #"{"season":\#(season),"episode":\#(number),"airsAt":1,"onDisk":\#(onDisk),"monitored":true,"id":"series:3:s\#(season):e\#(number)"}"#
        }
        func season(_ number: Int, missing: [Int], episodes: [String]) -> String {
            let missed = missing.map { #"{"season":\#(number),"episode":\#($0),"airsAt":1}"# }.joined(separator: ",")
            return #"""
            {"id":"series:3:s\#(number)","number":\#(number),"monitored":true,"have":0,"total":3,"sizeBytes":0,"missing":[\#(missed)],
             "episodes":[\#(episodes.joined(separator: ","))],"qualities":[],"audioLanguages":[],"subtitleLanguages":[]}
            """#
        }
        let first = season(1, missing: [2], episodes: [episode(1, 1, onDisk: true), episode(1, 2)])
        let second = season(2, missing: [1, 2], episodes: [episode(2, 1), episode(2, 2), episode(2, 3)])
        let whole = season(3, missing: [], episodes: [episode(3, 1, onDisk: true)])
        return try read(TitleDetail.self, #"{"id":"series:3","seasons":[\#([first, second, whole].joined(separator: ","))],"searchable":true}"#)
    }

    @Test func aSeasonIsGrabbedAsOneOrEpisodeByEpisode() throws {
        let detail = try series()
        let seasons = try #require(detail.seasons)
        var grabbed = Grabbed()
        #expect(!grabbed.has(allOf: seasons[1]))
        // A season that misses nothing wasn't grabbed.
        #expect(!grabbed.has(allOf: seasons[2]))
        grabbed.insert("series:3:s2:e1")
        #expect(!grabbed.has(allOf: seasons[1]))
        grabbed.insert("series:3:s2:e2")
        // The one to air doesn't count.
        #expect(grabbed.has(allOf: seasons[1]))
        #expect(!grabbed.has(allOf: detail))
        grabbed.insert("series:3:s1")
        #expect(grabbed.has(allOf: detail))
        // The release picked for a season may bring one episode: the others can still be searched for.
        let episodes = try seasons[0].listed.map { try #require($0.id) }
        #expect(!episodes.contains(where: grabbed.has))
    }

    @Test func aMovieIsGrabbedByItsOwnId() throws {
        let movie = try read(TitleDetail.self, #"{"id":"movie:48","searchable":true,"interactiveSearch":true}"#)
        var grabbed = Grabbed()
        #expect(!grabbed.has(allOf: movie))
        grabbed.insert("movie:48")
        #expect(grabbed.has(allOf: movie))
    }

    @Test func aSeasonIsSearchedOnlyWhenSonarrWantsSomethingOfIt() throws {
        let seasons = try #require(try series().seasons)
        #expect(seasons.map(\.isSearched) == [true, true, false])
        var unmonitored = seasons[0]
        unmonitored.monitored = false
        #expect(!unmonitored.isSearched)
        // An episode's own searches: one the season misses, not one on disk or to air, nor in a season not searched.
        #expect(seasons[1].listed.map(seasons[1].searchableId) == ["series:3:s2:e1", "series:3:s2:e2", nil])
        #expect(seasons[0].listed.map(seasons[0].searchableId) == [nil, "series:3:s1:e2"])
        #expect(unmonitored.listed.map(unmonitored.searchableId) == [nil, nil])
        #expect([seasons[1].code, seasons[1].listed[0].code] == ["S02", "S02E01"])
    }

    /// `fields` beside what every release has.
    private func release(_ guid: String, _ fields: String = "") throws -> Release {
        let base = #""guid":"\#(guid)","indexerId":1,"indexer":"Aurora","title":"\#(guid)","protocol":"torrent","quality":"WEBDL-1080p""#
        let rest = [#""sizeBytes":1000000000"#, #""languages":[]"#, #""ageHours":12"#, #""rejected":false"#, #""rejections":[]"#]
            .filter { !fields.contains($0.prefix { $0 != ":" }) }
        return try read(Release.self, "{\(([base] + rest + (fields.isEmpty ? [] : [fields])).joined(separator: ","))}")
    }

    @Test func theReleasesSortByWhatTheySay() throws {
        let listed = try [
            release("one", #""customFormatScore":-10,"qualityWeight":5,"seeders":3,"sizeBytes":300,"ageHours":50"#),
            release("two", #""sizeBytes":100,"ageHours":2"#),
            release("three", #""customFormatScore":1500,"qualityWeight":9,"seeders":40,"sizeBytes":200,"ageHours":9"#),
            release("four", #""customFormatScore":1500,"qualityWeight":9,"seeders":3,"sizeBytes":200,"ageHours":9"#),
        ]
        func order(_ sort: ReleaseSort) -> [String] { sort.sorted(listed).map(\.guid) }
        #expect(order(.best) == ["one", "two", "three", "four"])
        // Ties keep the order given; one without a score goes last, even after a negative one.
        #expect(order(.score) == ["three", "four", "one", "two"])
        #expect(order(.quality) == ["three", "four", "one", "two"])
        #expect(order(.seeders) == ["three", "one", "four", "two"])
        #expect(order(.largest) == ["one", "three", "four", "two"])
        #expect(order(.smallest) == ["two", "three", "four", "one"])
        #expect(order(.newest) == ["two", "three", "four", "one"])
        #expect(ReleaseSort.score.sorted([]).isEmpty)
    }

    @Test func aReleaseSaysItsScoreItsFiguresAndItsOrigin() throws {
        #expect(try release("one", #""customFormatScore":1500"#).signedScore == "+1500")
        #expect(try release("one", #""customFormatScore":0"#).signedScore == "0")
        #expect(try release("one", #""customFormatScore":-50"#).signedScore == "-50")
        #expect(try release("one").signedScore == nil)
        let many = try release("one", #""seeders":1,"languages":["English","French"],"ageHours":50"#)
        let size = Format.bytes(1_000_000_000)
        #expect(many.figures.map(\.value) == ["1", size, "2 d"])
        #expect(many.figures.map(\.spoken) == ["1 seeder", size, "2 days old"])
        #expect(many.origin == "Aurora · English, French")
        // Found within the hour, or dated ahead by an indexer's clock.
        #expect(try release("one", #""ageHours":0.4"#).figures.last?.value == "< 1 h")
        #expect(try release("one", #""ageHours":-1"#).figures.last?.spoken == "less than an hour old")
        // No seeders on Usenet, and an indexer that doesn't say the language.
        #expect(try release("one").figures.map(\.value) == [size, "12 h"])
        #expect(try release("one").origin == "Aurora")
    }

    /// A row is titled by what tells its release from the others: not the title and year they all share.
    @Test(arguments: [
        ("Cellar.Door.2024.MULTI.VFF.1080p.WEB.EAC3.5.1.H265-FW", "MULTI VFF 1080p WEB EAC3 5.1 H265-FW"),
        ("Runner.2049.2017.1080p.WEB-DL.DDP5.1.H.264-NTb", "1080p WEB-DL DDP5.1 H.264-NTb"),
        ("Runner (2026) 1080p BluRay x264", "1080p BluRay x264"),
        ("Severance.S02E09E10.720p.ATVP-NTb", "S02E09E10 720p ATVP-NTb"),
        ("Severance.2022.S02.1080p.WEB-NTb", "S02 1080p WEB-NTb"),
        ("Runner (2026) [1080p] [BluRay] [5.1] [YTS.MX]", "[1080p] [BluRay] [5.1] [YTS MX]"),
        ("Runner.2024.1080p.WEB-DL (MULTI)", "1080p WEB-DL (MULTI)"),
        // A year after its quality isn't where its own begins.
        ("Runner.1080p.MULTi.BluRay.2019-GRP", "Runner 1080p MULTi BluRay 2019-GRP"),
        // Nothing to cut at, or nothing left after it.
        ("Runner.MULTi.1080p", "Runner MULTi 1080p"),
        ("Runner.2026", "Runner.2026"),
        ("", ""),
    ])
    func aRowIsTitledByWhatIsItsOwn(name: String, own: String) throws {
        var one = try release("one")
        one.title = name
        #expect(one.ownName == own)
    }

    @Test func aReleaseSaysHowMuchOfItIsFreeleech() throws {
        #expect(try release("one", #""freeleechPercent":100"#).freeleechLabel == "Freeleech")
        #expect(try release("one", #""freeleechPercent":50"#).freeleechLabel == "Freeleech \(Format.percent(0.5))")
        #expect(try release("one", #""freeleechPercent":0"#).freeleechLabel == nil)
        #expect(try release("one").freeleechLabel == nil)
    }

    @Test func itsPageSaysOnlyWhatIsKnown() throws {
        var full = try release("one", #"""
        "seeders":6,"leechers":1,"languages":["French"],"releaseGroup":"NTb","internal":true,"edition":"Director's Cut",
        "customFormats":["x265","MULTi"],"pageUrl":"https://tracker.example/torrents/42"
        """#)
        full.indexer = "Aurora (Prowlarr)"
        #expect(full.measures.map(\.name) == ["Seeders", "Leechers", "Size", "Age"])
        #expect(full.details.map(\.name) == ["Indexer", "Language", "Group", "Edition", "Custom formats"])
        #expect(full.details.map(\.value) == ["Aurora", "French", "NTb · Internal", "Director's Cut", "x265\nMULTi"])
        #expect(full.page?.absoluteString == "https://tracker.example/torrents/42")
        // Usenet, or an older Quai Home.
        let bare = try release("one")
        #expect(bare.measures.map(\.name) == ["Size", "Age"])
        #expect(bare.details.map(\.name) == ["Indexer"])
        #expect(bare.page == nil)
    }

    private func rejected(_ reasons: [String]...) throws -> Releases {
        let items = try reasons.enumerated().map { index, why in
            let quoted = why.map { "\"\($0)\"" }.joined(separator: ",")
            return try release("\(index)", #""rejected":true,"rejections":[\#(quoted)]"#)
        }
        return Releases(items: items)
    }

    /// The same reason on every release is said once, over the list; a row says only its own.
    @Test func whatRejectsThemAllIsSaidOnce() throws {
        let same = try rejected(["No upgrade"], ["No upgrade", "Too small"])
        #expect(same.sharedRejections == ["No upgrade"])
        #expect(same.allRejected(by: "Radarr")?.title == "Radarr rejected them all")
        #expect(same.allRejected(by: "Radarr")?.reason == "No upgrade")
        #expect(same.items.map { $0.rejection(besides: same.sharedRejections) } == [nil, "Too small"])
        #expect(same.items.map(same.greysGrab) == [false, false])
        let different = try rejected(["No upgrade"], ["Too small"], [])
        #expect(different.sharedRejections.isEmpty)
        #expect(different.allRejected(by: "Radarr")?.reason == "Each for its own reason.")
        #expect(different.items.map { $0.rejection(besides: []) } == ["No upgrade", "Too small", "Rejected"])
        #expect(different.items.map(different.greysGrab) == [true, true, true])
        let mixed = try releases()
        #expect(mixed.items.map(mixed.greysGrab) == [false, true, true])
        // One alone keeps its reason on its row; one accepted among them, and nothing is said of all.
        let alone = try rejected(["Too small"])
        #expect(alone.sharedRejections.isEmpty)
        #expect(alone.allRejected(by: "Radarr")?.title == "Radarr rejected it")
        #expect(alone.allRejected(by: "Radarr")?.reason == "Too small")
        #expect(try releases().allRejected(by: "Radarr") == nil)
        #expect(try releases().sharedRejections.isEmpty)
        #expect(Releases(items: []).allRejected(by: "Radarr") == nil)
    }

    @Test func theLineCountsWhatIsShown() throws {
        let all = try releases()
        #expect(all.line(shown: 3, by: .best) == "3 releases · Best first")
        #expect(all.line(shown: 1, by: .score) == "1 of 3 releases · Score")
    }

    @MainActor private final class Asked {
        var searches = 0
        var grabs: [String] = []
    }

    @MainActor private func interactive(_ found: Releases, _ asked: Asked, failing: Bool = false) -> InteractiveSearch {
        InteractiveSearch(id: "movie:48", title: "Runner", serviceName: "Radarr", search: {
            asked.searches += 1
            return found
        }, grab: { release in
            if failing { throw ConnectionError.homeOffline }
            asked.grabs.append(release.guid)
        })
    }

    @MainActor private func wait(until done: () -> Bool) async throws {
        for _ in 0..<200 where !done() { try await Task.sleep(for: .milliseconds(10)) }
        #expect(done())
    }

    /// iOS may make the page's views anew while it is open: the indexers are asked once all the same.
    @MainActor @Test func theIndexersAreAskedOnceHoweverOftenThePageAppears() async throws {
        let asked = Asked()
        let search = try interactive(releases(), asked)
        search.start()
        search.start()
        try await wait { search.releases != nil }
        search.start()
        try await Task.sleep(for: .milliseconds(50))
        #expect(asked.searches == 1)
        #expect(search.shown(by: .best).map(\.guid) == ["one", "two", "three"])
        search.hidesRejected = true
        #expect(search.shown(by: .best).map(\.guid) == ["one"])
    }

    @MainActor @Test func aRejectedReleaseIsGrabbedOnlyOnceConfirmed() async throws {
        let asked = Asked()
        let search = try interactive(releases(), asked)
        search.start()
        try await wait { search.releases != nil }
        let found = search.shown(by: .best)
        var done = 0
        search.pick(found[1]) { done += 1 }
        #expect(search.confirming?.guid == "two")
        #expect(asked.grabs.isEmpty)
        search.grab(found[1]) { done += 1 }
        try await wait { done == 1 }
        search.pick(found[0]) { done += 1 }
        try await wait { done == 2 }
        #expect(asked.grabs == ["two", "one"])
    }

    @MainActor @Test func aGrabThatFailsIsSaidAndCanBeTriedAgain() async throws {
        let search = try interactive(releases(), Asked(), failing: true)
        search.start()
        try await wait { search.releases != nil }
        var done = false
        search.pick(search.shown(by: .best)[0]) { done = true }
        #expect(search.grabbing == "one")
        try await wait { search.failure != nil && search.grabbing == nil }
        #expect(search.failure?.title == "Couldn't grab it")
        #expect(!done)
    }
}
