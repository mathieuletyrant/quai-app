import SwiftUI

/// A screen of the Screens menu (GLOSSARY): one a Home tile opens too, reached whatever the tiles are.
enum MenuScreen: String, CaseIterable, Identifiable {
    case upcoming, transfers, storage, trackers, services, spotted

    var id: String { rawValue }

    /// The kind of tile that opens it: the menu calls it by the same name, in the same color.
    var tile: HomeTile {
        switch self {
        case .upcoming: .upcoming
        case .transfers: .transfers
        case .storage: .storage
        case .trackers: .trackers
        case .services: .services
        case .spotted: .spotted
        }
    }

    /// Its tile's symbol, but Trackers': the same as Transfers', two lines above it.
    var systemImage: String {
        switch self {
        case .upcoming: "calendar"
        case .transfers: "arrow.up.arrow.down"
        case .storage: "internaldrive.fill"
        case .trackers: "antenna.radiowaves.left.and.right"
        case .services: "server.rack"
        case .spotted: ServiceLook.symbol("spotarr")
        }
    }

    var color: Color {
        switch self {
        case .upcoming: Palette.releases
        case .transfers: Palette.transfers
        case .storage: Palette.storage
        case .trackers: Palette.trackers
        case .services: Palette.ok
        case .spotted: ServiceLook.color("spotarr")
        }
    }

    /// The ones this home has: Transfers with a download client whose torrents its Quai Home lists,
    /// Spotted with Spotarr. Never less for a tile that was removed.
    static func offered(opensTransfers: Bool, offersSpotted: Bool) -> [MenuScreen] {
        allCases.filter { screen in
            switch screen {
            case .transfers: opensTransfers
            case .spotted: offersSpotted
            default: true
            }
        }
    }

    /// The screen a service tile opens: Services, but for a download client, whose figure counts its torrents:
    /// Transfers, once its Quai Home lists them.
    static func opened(byTileOf service: ServiceState, listsTorrents: Bool) -> MenuScreen {
        service.isDownloadClient && listsTorrents ? .transfers : .services
    }

    @MainActor @ViewBuilder var view: some View {
        switch self {
        case .upcoming: UpcomingView()
        case .transfers: TransfersView()
        case .storage: StorageView()
        case .trackers: TrackersView()
        case .services: ServicesView()
        case .spotted: SpottedView()
        }
    }
}

/// The Screens menu (GLOSSARY), beside the Home's title: the screens, then Edit Home.
struct ScreensMenu: View {
    let screens: [MenuScreen]
    /// Edit Home, last; nil while there is nothing to edit.
    let editHome: (() -> Void)?
    let open: (MenuScreen) -> Void

    var body: some View {
        MenuCapsule {
            Menu {
                ForEach(screens) { screen in
                    Button { open(screen) } label: {
                        Label { Text(screen.tile.title) } icon: { icon(screen) }
                    }
                    .accessibilityIdentifier("open-\(screen.rawValue)")
                }
                if let editHome {
                    Divider()
                    Button("Edit Home", systemImage: "square.grid.2x2", action: editHome)
                }
            } label: {
                MenuIcon(systemImage: "list.bullet", label: String(localized: "Screens"))
            }
            .accessibilityIdentifier("screens-menu")
        }
    }

    /// A menu draws a symbol in its text's color, unless the image carries its own.
    private func icon(_ screen: MenuScreen) -> Image {
        guard let symbol = UIImage(systemName: screen.systemImage) else { return Image(systemName: screen.systemImage) }
        return Image(uiImage: symbol.withTintColor(UIColor(screen.color), renderingMode: .alwaysOriginal))
    }
}
