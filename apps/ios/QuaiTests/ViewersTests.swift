import Foundation
import Testing
@testable import Quai

struct ViewersTests {
    private typealias Followed = Components.Schemas.FollowedViewers

    @Test func theRowSaysWhoseThisIPhoneFollows() {
        #expect(Followed.everyone.value == "Everyone")
        #expect(Followed(names: ["marc"], notNamed: false).value == "marc")
        #expect(Followed(names: ["marc", "léa"], notNamed: false).value == "marc, léa")
        #expect(Followed(names: ["marc"], notNamed: true).value == "marc, Not named")
        #expect(Followed(names: [], notNamed: true).value == "Not named")
    }

    @Test func aViewerIsFollowedOrNoLongerTheOthersAsTheyWere() {
        let marc = Followed.everyone.following("marc", true)
        #expect(marc == Followed(names: ["marc"], notNamed: false))
        #expect(marc.following("marc", true).names == ["marc"])
        let both = Followed(names: ["marc"], notNamed: true).following("léa", true)
        #expect(both == Followed(names: ["marc", "léa"], notNamed: true))
        // The last one off: everyone again.
        #expect(marc.following("marc", false) == .everyone)
    }

    /// Those followed stay in the list while the media server doesn't answer, or no longer names them.
    @Test func theViewersToChooseFrom() {
        let followed = Followed(names: ["old"], notNamed: false)
        #expect(ViewersView.offered(nil, followed: followed) == ["old"])
        #expect(ViewersView.offered([.init(name: "marc")], followed: followed) == ["marc", "old"])
        #expect(ViewersView.offered([.init(name: "old"), .init(name: "marc")], followed: followed) == ["old", "marc"])
        #expect(ViewersView.offered([], followed: .everyone).isEmpty)
    }

    /// Nothing to choose without a media server, until the services are known, nor on a Quai Home from before.
    @MainActor @Test func offeredOnlyWithAMediaServer() {
        let connection = Connection()
        connection.disconnect()
        #expect(!connection.offersViewers)
        #expect(connection.followedViewers == .everyone)
        #expect(Connection.offersViewers(home: "3.50.0", services: [.radarr, .plex]))
        #expect(Connection.offersViewers(home: "dev", services: [.silo]))
        #expect(!Connection.offersViewers(home: "3.50.0", services: [.radarr, .sonarr]))
        #expect(!Connection.offersViewers(home: "3.50.0", services: nil))
        #expect(!Connection.offersViewers(home: "3.49.0", services: [.jellyfin]))
        #expect(!Connection.offersViewers(home: nil, services: [.jellyfin]))
    }
}
