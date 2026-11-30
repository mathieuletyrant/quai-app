import Testing
@testable import Quai

struct QuietFilterTests {
    /// The app's report each time it opens sends this: with no Focus on, iOS must say "not quiet"
    /// rather than nothing, or an iPhone left quiet by a lost report would stay so.
    @Test func isNotQuietWithoutAFocus() async {
        #expect(await QuietFilter.isQuiet() == false)
    }
}
