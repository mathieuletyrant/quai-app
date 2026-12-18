import SwiftUI
import Testing
@testable import Quai

struct WideScreenTests {
    /// The Home's width inside its gutters: iPhones held upright, iPhone Duo closed.
    @Test(arguments: [288, 339, 343, 370, 408] as [CGFloat])
    func oneColumnOfTheWholeWidthOnAnIPhoneHeldUpright(width: CGFloat) {
        #expect(TileColumns.count(in: width) == 1)
        #expect(TileColumns.columnWidth(in: width) == width)
        let placed = TileColumns.place(heights: [100, 50, 80], in: width)
        #expect(placed.origins == [CGPoint(x: 0, y: 0), CGPoint(x: 0, y: 112), CGPoint(x: 0, y: 174)])
        #expect(placed.height == 254)
    }

    @Test func twoColumnsOnceEachHoldsATileAsAnIPhoneDoes() {
        #expect(TileColumns.count(in: 611) == 1)
        #expect(TileColumns.count(in: 612) == 2)
        #expect(TileColumns.columnWidth(in: 612) == 300)
    }

    @Test func tilesGoLeftThenRightEachUnderTheOneAboveIt() {
        let placed = TileColumns.place(heights: [200, 100, 50, 60], in: 812)
        #expect(placed.origins == [CGPoint(x: 0, y: 0), CGPoint(x: 412, y: 0), CGPoint(x: 0, y: 212), CGPoint(x: 412, y: 112)])
        #expect(placed.height == 262)
    }

    @Test func noTileTakesNoRoomAndOneTileItsColumn() {
        #expect(TileColumns.place(heights: [], in: 812).height == 0)
        #expect(TileColumns.place(heights: [90], in: 812).height == 90)
        #expect(TileColumns.columnWidth(in: 0) == 0)
    }

    /// How many titles SwiftUI puts in a row: 120 of them, each 10 pt high, read off the grid's height.
    @MainActor private func perRow(_ columns: [GridItem], in width: CGFloat) -> Int {
        let grid = LazyVGrid(columns: columns, spacing: 0) {
            ForEach(0 ..< 120, id: \.self) { _ in Color.clear.frame(height: 10) }
        }
        let size = UIHostingController(rootView: grid).sizeThatFits(in: CGSize(width: width, height: .greatestFiniteMagnitude))
        return Int((1200 / size.height).rounded())
    }

    /// The Library's width on iPhones held upright, iPhone Duo closed among them: inside its gutters,
    /// then with the A to Z index beside the titles (14 pt less).
    @MainActor @Test(arguments: [339, 343, 361, 370, 398, 408] as [CGFloat], [0, 14] as [CGFloat])
    func fourSmallPostersOrThreePostersInARowOnAnIPhoneHeldUpright(width: CGFloat, index: CGFloat) {
        #expect(perRow(TitleColumns.smallPosters, in: width - index) == 4)
        #expect(perRow(TitleColumns.posters, in: width - index) == 3)
        #expect(perRow(TitleColumns.cards, in: width - index) == 1)
    }

    /// An iPhone on its side, then iPhone Duo open.
    @MainActor @Test(arguments: [750, 830] as [CGFloat])
    func aWiderPageHoldsMoreSmallPostersInARow(width: CGFloat) {
        let small = perRow(TitleColumns.smallPosters, in: width)
        #expect(small > 4)
        #expect(small > perRow(TitleColumns.posters, in: width))
    }

    @Test func theHeaderStaysClearOfTheEdgeWhereIOSKeepsNoRoomAtTheTop() {
        // An iPhone held upright, the clock over the page; then iPhone Duo, the clock on the side.
        #expect(Metrics.headerClearance(safeArea: 59, inSheet: false) == 8)
        #expect(Metrics.headerClearance(safeArea: 0, inSheet: false) == 28)
        #expect(Metrics.headerClearance(safeArea: 12, inSheet: false) == 16)
        #expect(Metrics.headerClearance(safeArea: 0, inSheet: true) == 8)
    }

    @Test func aTitlePageIsOneColumnOnAnIPhoneHeldUpright() {
        for room in [CGSize.zero, CGSize(width: 320, height: 568), CGSize(width: 402, height: 874), CGSize(width: 563, height: 800)] {
            let columns = TitlePageColumns(in: room)
            #expect(!columns.wide)
            #expect(columns.posterWidth == 104)
        }
    }

    @Test func aTitlePageIsTwoColumnsOnceItsDetailsHoldAnIPhonesWidth() {
        #expect(TitlePageColumns(in: CGSize(width: 564, height: 835)) == TitlePageColumns(in: CGSize(width: 951, height: 835)))
        #expect(TitlePageColumns(in: CGSize(width: 564, height: 835)).posterWidth == TitlePageColumns.side)
        // An iPhone on its side: a smaller poster, so the title under it shows.
        #expect(TitlePageColumns(in: CGSize(width: 800, height: 400)).posterWidth == 144)
    }

    @Test func thePosterStaysInViewWhileTheDetailsScroll() {
        #expect(TitlePageColumns.pinned(top: 0, height: 500, room: 800) == 0)
        #expect(TitlePageColumns.pinned(top: 60, height: 500, room: 800) == 0)
        #expect(TitlePageColumns.pinned(top: -300, height: 500, room: 800) == 300)
        // Taller than the page: its end shows before it stays.
        #expect(TitlePageColumns.pinned(top: -100, height: 1000, room: 800) == 0)
        #expect(TitlePageColumns.pinned(top: -300, height: 1000, room: 800) == 100)
    }

    @Test func aTitleSheetOpensHalfUpOnlyOnAnIPhoneHeldUpright() {
        #expect(HalfPage.height(of: 800, horizontal: .compact, vertical: .regular) == 400)
        #expect(HalfPage.height(of: 800, horizontal: nil, vertical: nil) == 400)
        #expect(HalfPage.height(of: 835, horizontal: .regular, vertical: .regular) == 835)
        #expect(HalfPage.height(of: 400, horizontal: .compact, vertical: .compact) == 400)
    }

    @Test func aTitlePagesPosterIsLargerThanTheLibrarysWhoeverGivesIt() {
        #expect(PosterSize.page.url("https://image.tmdb.org/t/p/original/a.jpg")?.absoluteString == "https://image.tmdb.org/t/p/w500/a.jpg")
        #expect(PosterSize.page.url("https://image.tmdb.org/t/p/w342/a.jpg")?.absoluteString == "https://image.tmdb.org/t/p/w500/a.jpg")
        #expect(PosterSize.page.url("https://quai.stream/posters/a.jpg")?.absoluteString == "https://quai.stream/posters/a.jpg")
        #expect(PosterSize.page.url(nil) == nil)
    }
}
