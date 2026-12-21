import Foundation
import OpenAPIRuntime

// Upcoming: what the stack will do on its own, by date.
extension Connection {
    /// What comes and goes; what goes is the To fix list's. `now` (a pull) reads every service again.
    func loadUpcoming(now: Bool = false) async {
        await read(\.upcoming, failure: \.upcomingError) {
            try await $0.getUpcoming(query: .init(read: now ? .now : nil, unavailable: .since)).ok.body.json
        }
    }
}
