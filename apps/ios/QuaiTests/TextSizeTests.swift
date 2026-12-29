import SwiftUI
import Testing
@testable import Quai

/// The app follows the iPhone's text size (Settings → Display & Brightness → Text Size).
@MainActor
struct TextSizeTests {
    /// The height a view takes on an iPhone's width at that text size.
    private func height(_ view: some View, at size: DynamicTypeSize, width: CGFloat = 370) -> CGFloat {
        let controller = UIHostingController(rootView: view.environment(\.dynamicTypeSize, size))
        return controller.sizeThatFits(in: CGSize(width: width, height: 5000)).height
    }

    @Test func aRowKeepsItsHeightAtTheDefaultSizeAndGrowsWithTheText() {
        let row = ListRow(title: "Appearance", systemImage: "circle", value: "Automatic", chevron: true)
        #expect(height(row, at: .large) == 48)
        #expect(height(row, at: .accessibility2) > 48)
    }

    @Test func aTextBetweenTwoStylesGrowsToo() {
        let text = Text("Monitor").scaledFont(14)
        #expect(height(text, at: .accessibility2) > height(text, at: .large))
    }

    @Test func textStopsGrowingAtTheLargestSizeTheAppLaysOut() {
        let text = Text("Monitor").font(QuaiFont.body).largestTextSize()
        #expect(height(text, at: .accessibility5) == height(text, at: .accessibility2))
        #expect(height(text, at: .accessibility2) > height(text, at: .accessibility1))
    }

    @Test func whereTheRoomIsFixedTextStopsSooner() {
        let text = Text("Wanted").font(QuaiFont.body).largestTextSizeInFixedRoom()
        #expect(height(text, at: .accessibility2) == height(text, at: .xxLarge))
        #expect(height(text, at: .xxLarge) > height(text, at: .large))
    }

    @Test func aTitleTakesASecondLineOnlyAtTheAccessibilitySizes() {
        let title = Text("A title far too long to hold on a single line of an iPhone, whatever its size").font(QuaiFont.body)
        let oneLine = Text("A").font(QuaiFont.body)
        #expect(height(title.oneLineUnlessLarge(), at: .xxxLarge) == height(oneLine, at: .xxxLarge))
        #expect(height(title.oneLineUnlessLarge(), at: .accessibility1) > height(oneLine, at: .accessibility1))
    }

    @Test func aValueGoesUnderItsTitleOnlyWhenBothDoNotFit() {
        let short = TitleAndValue { Text("Flows").lineLimit(1) } value: { Text("4").lineLimit(1) }
        let long = TitleAndValue { Text("Appearance of the app").lineLimit(1) } value: { Text("Automatic").lineLimit(1) }
        #expect(height(long, at: .large) == height(short, at: .large))
        #expect(height(long, at: .accessibility2) > height(short, at: .accessibility2))
    }

    @Test func howAStreamIsSentGoesUnderItsFormatsOnlyWhenBothDoNotFit() {
        func row(_ stream: Components.Schemas.PlaybackStream) -> PlaybackStreamRow {
            PlaybackStreamRow(name: "Video", systemImage: "film", stream: stream)
        }
        let short = row(.init(file: "HEVC", method: .directPlay))
        let long = row(.init(file: "4K · HEVC · Dolby Vision", method: .directPlay))
        #expect(height(long, at: .large) == height(short, at: .large))
        #expect(height(long, at: .accessibility2) > height(short, at: .accessibility2))
        let converted = row(.init(file: "4K · HEVC · Dolby Vision", sent: "720p · H.264", method: .transcode))
        // A card's room on an iPhone, then too little.
        #expect(height(converted, at: .large, width: 330) == height(short, at: .large, width: 330))
        #expect(height(converted, at: .large, width: 220) > height(short, at: .large, width: 220))
    }

    @Test func aCardsButtonsStackOnlyAtTheAccessibilitySizes() {
        let one = ButtonRow { Button("Keep") {}.buttonStyle(FixButtonStyle()) }
        let two = ButtonRow {
            Button("Keep") {}.buttonStyle(FixButtonStyle())
            Button("Let it go") {}.buttonStyle(FixButtonStyle(prominent: false))
        }
        #expect(height(two, at: .xxxLarge) == height(one, at: .xxxLarge))
        #expect(height(two, at: .accessibility1) == 2 * height(one, at: .accessibility1) + 8)
    }

    @Test func theServicesTileHasFourNamesOnALineTwoAtTheAccessibilitySizes() throws {
        let two = try ServicesTile(overview: overview(["radarr", "sonarr"]))
        let four = try ServicesTile(overview: overview(["radarr", "sonarr", "prowlarr", "seerr"]))
        #expect(height(four, at: .xxxLarge) == height(two, at: .xxxLarge))
        #expect(height(four, at: .accessibility1) > height(two, at: .accessibility1))
    }

    private func overview(_ services: [String]) throws -> Components.Schemas.ServicesOverview {
        let items = services.map { #"{"service":"\#($0)","answers":true}"# }.joined(separator: ",")
        return try JSONDecoder().decode(Components.Schemas.ServicesOverview.self, from: Data(#"{"items":[\#(items)]}"#.utf8))
    }
}
