import Foundation
import Testing
@testable import Quai

/// A pairing's failure names the Quai Cloud asked, and says what to check.
struct PairingErrorTests {
    private func said(_ reason: ConnectionError, _ addresses: String...) -> String {
        PairingError(reason: reason, asked: addresses.compactMap(URL.init(string:))).localizedDescription
    }

    @Test func anUnknownCodeNamesTheQuaiCloudAsked() {
        #expect(said(.invalidCode, PairingLink.hostedCloud) == """
        cloud.quai.stream doesn't know this code: mistyped, already used or expired. \
        Show a new one in the console, and check that your Quai Home links to this Quai Cloud.
        """)
    }

    @Test func anAddressOutOfReachIsNamed() {
        #expect(said(.unreachable, "http://umbrel.local:3078") == "Can't reach umbrel.local:3078, a local address. Connect this iPhone to your home's Wi-Fi, then try again.")
        // One address from outside is enough: being away from home isn't why.
        #expect(said(.unreachable, "http://umbrel.local:3078", "https://quai.example.com") == "Can't reach umbrel.local:3078 or quai.example.com. Check the address and this iPhone's connection, then try again.")
    }

    @Test func aQRCodeWithoutAnAddressSaysSo() {
        #expect(said(.unreachable) == "This QR code holds no Quai Cloud address. Show a new one in the console.")
    }

    /// Settings → Connection, where the access headers are, can't be reached before pairing.
    @Test func aProxyOrAMissingQuaiHomeIsSaidForAnIPhoneNotPairedYet() {
        #expect(said(.blockedByProxy, "https://quai.example.com").hasPrefix("A proxy in front of quai.example.com refused this iPhone."))
        #expect(!said(.blockedByProxy, "https://quai.example.com").contains("Settings"))
        #expect(said(.homeOffline, "https://quai.example.com").hasPrefix("quai.example.com has no Quai Home connected."))
    }

    @Test func theRestKeepsItsWords() {
        #expect(said(.updateRequired("Update Quai Home."), PairingLink.hostedCloud) == "Update Quai Home.")
        #expect(said(.server(500), PairingLink.hostedCloud) == ConnectionError.server(500).localizedDescription)
    }

    @Test func namesTheQuaiCloudInAnyFailureButACancelledCall() throws {
        let cloud = try #require(URL(string: PairingLink.hostedCloud))
        #expect(PairingError.naming([cloud], in: ConnectionError.invalidCode) as? PairingError == PairingError(reason: .invalidCode, asked: [cloud]))
        // The probe answered, then the connection was lost.
        #expect(PairingError.naming([cloud], in: URLError(.timedOut)) as? PairingError == PairingError(reason: .unreachable, asked: [cloud]))
        #expect(PairingError.naming([cloud], in: URLError(.cancelled)).isCancellation)
        #expect(PairingError.naming([cloud], in: CancellationError()).isCancellation)
    }

    @Test(arguments: [
        "http://umbrel.local:3078", "http://192.168.1.10:8787", "http://10.0.0.2", "http://172.16.0.1", "http://172.31.0.1",
        "http://169.254.1.1", "http://127.0.0.1:1", "http://cloud:8787", "http://server.LAN", "http://[fd00::1]:8787",
    ])
    func knowsALocalAddress(_ address: String) {
        #expect(URL(string: address)?.isLocal == true)
    }

    @Test(arguments: [
        PairingLink.hostedCloud, "https://quai.example.com", "http://172.32.0.1", "http://100.64.0.1", "http://192.169.1.1",
        "https://10.example.com", "https://local.example.com", "http://[2001:db8::1]",
    ])
    func knowsAnAddressFromOutside(_ address: String) {
        #expect(URL(string: address)?.isLocal == false)
    }

    /// Before pairing, what to paste in a message for help says why the pairing failed.
    @MainActor @Test func theDiagnosticsSayWhyThePairingFailed() async throws {
        let connection = Connection()
        connection.disconnect()
        #expect(connection.diagnostics().contains("Connection: Not paired"))
        #expect(!connection.diagnostics().contains("Last error"))
        let link = try PairingLink(code: "ABCD2345", serverURLs: [#require(URL(string: "http://127.0.0.1:1"))])
        await #expect(throws: PairingError(reason: .unreachable, asked: link.serverURLs)) {
            try await connection.pair(link, name: "iPhone")
        }
        #expect(connection.diagnostics().contains("Last error: Can't reach 127.0.0.1:1, a local address."))
        // The code lets an iPhone in: it isn't for pasting.
        #expect(!connection.diagnostics().contains("ABCD2345"))
    }
}

struct HelpTests {
    /// The addresses of quai.stream's support page.
    @Test func theAddressesAreWholeOnes() {
        #expect(Help.discord?.absoluteString == "https://discord.gg/ytrjjGXTKZ")
        #expect(Help.mail?.absoluteString == "mailto:support@quai.stream")
    }
}
