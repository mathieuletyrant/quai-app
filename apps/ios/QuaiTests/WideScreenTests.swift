import CoreGraphics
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

    @Test func theHeaderStaysClearOfTheEdgeWhereIOSKeepsNoRoomAtTheTop() {
        // An iPhone held upright, the clock over the page; then iPhone Duo, the clock on the side.
        #expect(Metrics.headerClearance(safeArea: 59, inSheet: false) == 8)
        #expect(Metrics.headerClearance(safeArea: 0, inSheet: false) == 28)
        #expect(Metrics.headerClearance(safeArea: 12, inSheet: false) == 16)
        #expect(Metrics.headerClearance(safeArea: 0, inSheet: true) == 8)
    }
}
