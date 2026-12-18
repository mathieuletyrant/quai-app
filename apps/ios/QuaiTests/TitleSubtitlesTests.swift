import Foundation
import Testing
@testable import Quai

/// A title's subtitles, as its page shows them.
struct TitleSubtitlesTests {
    private let english = Locale(identifier: "en_GB")

    private func read(_ json: String) throws -> TitleSubtitles {
        try JSONDecoder().decode(TitleSubtitles.self, from: Data(json.utf8))
    }

    @Test func eachEpisodeSaysTheSubtitlesItHasAndThoseItMisses() throws {
        let title = try read(#"""
        {"items":[
          {"id":"series:3:s1","languages":["fr","en"],"episodes":[],"missing":[]},
          {"id":"series:3:s2","languages":["fr"],"episodes":[{"episode":1,"languages":["fr","en"]},{"episode":2,"languages":["fr"]}],"missing":[
            {"language":"en","forced":false,"hearingImpaired":false,"episodes":[2,3]},
            {"language":"es","forced":false,"hearingImpaired":true,"episodes":[2]}
          ]}
        ]}
        """#)
        let second = try #require(title.of("series:3:s2"))
        #expect(second.languages(of: 1) == ["fr", "en"])
        #expect(second.missing(in: 1).isEmpty)
        #expect(second.missing(in: 2).map { $0.name(locale: english) } == ["English", "Spanish (hearing impaired)"])
        // Not on disk when Bazarr was read: unknown, not none.
        #expect(second.languages(of: 4) == nil)
        // Nothing of it on disk.
        #expect(title.of("series:3:s3") == nil)
    }

    @Test func aMovieSaysTheLanguageAlone() throws {
        let title = try read(#"""
        {"items":[{"id":"movie:12","languages":[],"episodes":[],"missing":[
          {"language":"pt-BR","forced":false,"hearingImpaired":false,"episodes":[]},
          {"language":"fr","forced":true,"hearingImpaired":false,"episodes":[]}
        ]}]}
        """#)
        #expect(title.of("movie:12")?.missing.map { $0.name(locale: english) }
            == ["Portuguese (Brazil)", "French (forced)"])
    }

    @Test func aTitleWithNothingOnDiskHasNone() throws {
        #expect(try read(#"{"items":[]}"#).of("movie:48") == nil)
    }
}
