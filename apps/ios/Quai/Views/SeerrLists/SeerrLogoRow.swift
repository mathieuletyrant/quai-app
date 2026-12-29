import SwiftUI

typealias SeerrLogo = Components.Schemas.SeerrLogo

extension SeerrLogo: Identifiable {}

/// The studios, or the networks (GLOSSARY: Studio, Network), of the home's Seerr, as a row of the Search tab.
struct SeerrLogos: Identifiable, Equatable {
    /// What the iPhone's preferences keep it unchecked by, beside the Seerr lists' ids.
    let id: String
    let name: String
    let logos: [SeerrLogo]
}

extension Components.Schemas.SeerrLists {
    /// The rows of logos the Search tab has, over its Seerr lists: the studios, then the networks, each
    /// only while Seerr has it enabled. Temporary (docs/temporary-code.md): none from a Quai Home before them.
    var logoRows: [SeerrLogos] {
        [
            SeerrLogos(id: "studios", name: String(localized: "Studios"), logos: studios ?? []),
            SeerrLogos(id: "networks", name: String(localized: "Networks"), logos: networks ?? []),
        ].filter { !$0.logos.isEmpty }
    }
}

extension SeerrLogo {
    /// The logo in one ink, light on a dark screen and dark on a light one: TMDB draws it so, its shades kept
    /// as shades of that ink, where the logo's own colors would vanish on one of the two.
    func url(on scheme: ColorScheme) -> URL? {
        let ink = scheme == .dark ? "ffffff,bababa" : "000000,454545"
        return URL(string: logoUrl.replacing("/t/p/w500/", with: "/t/p/w500_filter(duotone,\(ink))/"))
    }
}

/// The studios or the networks on the Search tab, before a search. A logo opens its titles.
struct SeerrLogoRow: View {
    let row: SeerrLogos

    var body: some View {
        SeerrShelf(name: row.name) {
            ForEach(row.logos) { logo in
                NavigationLink {
                    SeerrListView(id: logo.id, name: logo.name, firstPage: 1)
                } label: {
                    SeerrLogoTile(logo: logo)
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// A row of the Search tab, before a search: its name over what scrolls sideways, genres or logos.
struct SeerrShelf<Content: View>: View {
    let name: String
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(name)
                .font(QuaiFont.headline)
                .foregroundStyle(Palette.primaryText)
                .accessibilityAddTraits(.isHeader)
            ScrollView(.horizontal) {
                LazyHStack(spacing: 10) { content }
                    .padding(.horizontal, Metrics.gutter)
            }
            .scrollIndicators(.hidden)
            // Edge to edge, as the lists' posters.
            .padding(.horizontal, -Metrics.gutter)
        }
    }
}

/// One logo, or the name until (or unless) it loads.
private struct SeerrLogoTile: View {
    @Environment(\.colorScheme) private var colorScheme
    let logo: SeerrLogo

    var body: some View {
        RemoteImage(url: logo.url(on: colorScheme)) { phase in
            if case let .loaded(image) = phase {
                image.resizable().scaledToFit()
            } else {
                Text(logo.name)
                    .font(QuaiFont.headline)
                    .foregroundStyle(Palette.primaryText)
                    .multilineTextAlignment(.center)
                    .minimumScaleFactor(0.7)
            }
        }
        .padding(.horizontal, 18)
        .padding(.vertical, 16)
        // Two and a part of the third on an iPhone, so the row shows it scrolls.
        .frame(width: 138, height: 78)
        .background(Palette.tile, in: RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(logo.name)
    }
}
