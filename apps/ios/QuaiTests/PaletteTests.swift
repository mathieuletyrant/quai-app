import SwiftUI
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
        #expect(RGB(hex: "#12345") == nil)
        #expect(RGB(hex: "#GGGGGG") == nil)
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

    /// `onSymbolSquare()` gives a symbol a dark environment: there, a color is its bright value,
    /// whatever the iPhone's appearance.
    @Test func aSymbolOnTheSquareTakesTheBrightValue() {
        var onLightScreen = EnvironmentValues()
        onLightScreen.colorScheme = .light
        var onSquare = onLightScreen
        onSquare.colorScheme = .dark
        #expect(Self.hex(Palette.requests, in: onLightScreen) == "#5251D6")
        #expect(Self.hex(Palette.requests, in: onSquare) == "#8B8CF8")
    }

    /// "#RRGGBB": the color as SwiftUI resolves it in an environment.
    private static func hex(_ color: Color, in environment: EnvironmentValues) -> String {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        UIColor(cgColor: color.resolve(in: environment).cgColor).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        return String(format: "#%02X%02X%02X", Int((red * 255).rounded()), Int((green * 255).rounded()), Int((blue * 255).rounded()))
    }

    @Test func theInkOnABrightServiceColorFollowsTheAppearance() {
        let ink = UIColor(Palette.inkOnBright)
        #expect(ink.resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)) == UIColor(hex: "#FFFFFF"))
        #expect(ink.resolvedColor(with: UITraitCollection(userInterfaceStyle: .dark)) == UIColor(hex: "#0B0B0F"))
    }
}
