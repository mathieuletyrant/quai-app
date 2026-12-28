import SwiftUI
import WidgetKit

@main
struct QuaiWidgetsBundle: WidgetBundle {
    var body: some Widget {
        QuaiLiveActivity()
        UpcomingWidget()
        RequestsWidget()
        StorageWidget()
        CountsWidget()
        SearchWidget()
        SearchControl()
    }
}
