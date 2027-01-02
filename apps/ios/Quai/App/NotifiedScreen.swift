import Foundation

/// A screen a notification (`open`) or a Widget (`WidgetLink`) names, over the Home: To fix (a fix), Upcoming
/// (today's releases), Trackers (a freeleech), and what the other Widgets show.
enum NotifiedScreen: String, Hashable, CaseIterable {
    case fixes, upcoming, trackers, requests, storage, alerts
}
