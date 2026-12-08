import Testing
import UIKit
@testable import Quai

struct PaletteTests {
    @Test func eachFlowColorHasItsLightTwin() {
        #expect(Palette.lightTwin(of: "#FFC230") == "#A86400")
        #expect(Palette.lightTwin(of: "#6fd3c2") == "#0E8070")
        for hex in FlowEditing.palette {
            #expect(Palette.lightTwin(of: hex) != hex)
        }
    }

    @Test func anotherColorIsDarkenedOnALightScreen() {
        #expect(Palette.lightTwin(of: "#FFFFFF") == "#9E9E9E")
        #expect(Palette.lightTwin(of: "#000000") == "#000000")
    }

    @Test func aColorThatIsNoHexIsQuaisGreen() {
        #expect(Palette.lightTwin(of: "") == "#0E8070")
        #expect(Palette.lightTwin(of: "teal") == "#0E8070")
        #expect(Palette.rgb("#12345") == nil)
        #expect(Palette.rgb("#GGGGGG") == nil)
    }

    @Test func aColorFollowsTheAppearance() {
        let accent = UIColor(Palette.accent)
        let light = accent.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        let dark = accent.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark))
        #expect(light == UIColor(hex: "#0E8070"))
        #expect(dark == UIColor(hex: "#6FD3C2"))
    }

    @Test func aFlowColorFollowsTheAppearanceToo() {
        let flow = UIColor(Palette.flow("#8B8CF8"))
        #expect(flow.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)) == UIColor(hex: "#5251D6"))
        #expect(flow.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark)) == UIColor(hex: "#8B8CF8"))
    }
}
