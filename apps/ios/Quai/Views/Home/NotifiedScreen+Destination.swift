import SwiftUI

extension NotifiedScreen {
    /// The screen itself, over the Home: from a notification, a Widget or a Home count.
    @MainActor @ViewBuilder var destination: some View {
        switch self {
        case .fixes: FixesView()
        case .upcoming: UpcomingView()
        case .requests: RequestsView()
        case .storage: StorageView()
        case .alerts: AlertsView()
        }
    }
}
