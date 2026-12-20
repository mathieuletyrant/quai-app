import Testing
@testable import Quai

struct RequesterPickerTests {
    private let users: [Components.Schemas.SeerrUser] = [.init(id: 1, name: "Julie"), .init(id: 7, name: "Sam")]

    @Test func seerrsUsersAsItListsThem() {
        #expect(RequesterPicker.requesters(users: users, chosen: nil) == [1, 7])
        #expect(RequesterPicker.requesters(users: users, chosen: 7) == [1, 7])
        #expect(RequesterPicker.requesters(users: [], chosen: nil) == [])
    }

    /// The users not read yet, or the one chosen gone from Seerr: the menu still ticks it.
    @Test func theOneChosenStaysWhenSeerrDoesntListIt() {
        #expect(RequesterPicker.requesters(users: [], chosen: 7) == [7])
        #expect(RequesterPicker.requesters(users: users, chosen: 9) == [1, 7, 9])
        #expect(RequesterPicker.name(9, users: users) == "A Seerr user")
    }

    @Test func theRowSaysWhereATitleGoes() {
        #expect(RequesterPicker.value(nil, users: users) == "Radarr & Sonarr")
        #expect(RequesterPicker.value(7, users: users) == "Seerr · Sam")
        #expect(RequesterPicker.value(7, users: []) == "Seerr")
    }
}

struct ChooseRequesterTests {
    /// Nothing to choose until Seerr lists its users, nor while it doesn't answer or is too old.
    @MainActor @Test func offeredOnlyOnceSeerrListsItsUsers() {
        let connection = Connection()
        connection.disconnect()
        connection.devicePreferences = Components.Schemas.DevicePreferences(notifiedAlerts: [], gone: [])
        #expect(!connection.offersRequester)
        connection.seerrUsers = .init(items: [.init(id: 1, name: "Sam")], status: .ok)
        #expect(connection.offersRequester)
        for status: Components.Schemas.SearchStatus in [.unavailable, .outdated, .notConfigured] {
            connection.seerrUsers = .init(items: [], status: status)
            #expect(!connection.offersRequester)
        }
    }

    /// A home whose Quai Home doesn't reach Seerr offers nothing, even with users read before.
    @MainActor @Test func notOfferedWhenSeerrIsntReached() {
        let connection = Connection()
        connection.disconnect()
        connection.devicePreferences = Components.Schemas.DevicePreferences(notifiedAlerts: [], gone: [], seerrUserId: 1)
        connection.seerrUsers = .init(items: [.init(id: 1, name: "Sam")], status: .ok)
        connection.alerts = .init(items: [], enabled: [], services: [.radarr, .sonarr])
        #expect(!connection.offersRequester)
    }

    /// An iPhone that requests as someone keeps the row while Seerr doesn't answer, to undo it.
    @MainActor @Test func aChosenRequesterStaysWhileSeerrDoesntAnswer() {
        let connection = Connection()
        connection.disconnect()
        connection.devicePreferences = Components.Schemas.DevicePreferences(notifiedAlerts: [], gone: [], seerrUserId: 1)
        connection.seerrUsers = .init(items: [], status: .unavailable)
        #expect(connection.offersRequester)
    }

    /// Shown at once, but the server out of reach: the menu goes back to the choice it keeps.
    @MainActor @Test func aChoiceTheServerDidntSaveGoesBack() async {
        let connection = Connection()
        connection.disconnect()
        connection.devicePreferences = Components.Schemas.DevicePreferences(notifiedAlerts: [], gone: [])
        await #expect(throws: (any Error).self) { try await connection.chooseRequester(7) }
        #expect(connection.devicePreferences?.seerrUserId == nil)
    }
}
