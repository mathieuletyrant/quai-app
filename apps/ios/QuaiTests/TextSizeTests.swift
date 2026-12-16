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
}
