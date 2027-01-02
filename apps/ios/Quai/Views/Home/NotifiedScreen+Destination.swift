import SwiftUI

@MainActor extension NotifiedScreen {
    /// The screen itself, over the Home: from a notification, a Widget or a Home count.
    @ViewBuilder var destination: some View {
        switch self {
        case .fixes: FixesView()
        case .upcoming: UpcomingView()
        case .trackers: TrackersView()
        case .requests: RequestsView()
        case .storage: StorageView()
        case .alerts: AlertsView()
        }
    }
}
