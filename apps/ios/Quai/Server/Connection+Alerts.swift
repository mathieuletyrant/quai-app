import Foundation
import OpenAPIRuntime

// The services Quai Home reaches, and the alerts going on.
extension Connection {
    /// `now` (a pull): Quai Home asks every service again.
    func loadServices(now: Bool = false) async {
        await read(\.services) { try await $0.getServices(query: .init(read: now ? .now : nil)).ok.body.json }
    }

    /// The Transfers tile's read, every few seconds while the Home follows it: a failure keeps what
    /// was shown, and stops the tile's dot. One the Home left before its answer says nothing: the dot stays as it was.
    func loadTransfers() async {
        guard let read = try? await requiredClient().getTransfers().ok.body.json else {
            if !Task.isCancelled { transfersAnswered = false }
            return
        }
        transfers = read
        transfersAnswered = true
    }

    /// The Machine tile's read, as `loadTransfers`. Its answer can take a second.
    func loadMachine() async {
        guard let read = try? await requiredClient().getMachine().ok.body.json else {
            if !Task.isCancelled { machineAnswered = false }
            return
        }
        machine = read
        machineAnswered = true
    }

    /// The read of each tile the Home follows, for `HomeFollow.each` to ask together.
    func reads(of tiles: FollowedTiles) -> [@MainActor @Sendable () async -> Void] {
        var reads: [@MainActor @Sendable () async -> Void] = []
        if tiles.transfers { reads.append { await self.loadTransfers() } }
        if tiles.machine { reads.append { await self.loadMachine() } }
        return reads
    }

    /// Whether this Quai Home has the machine's read: from before, it isn't asked.
    var readsMachine: Bool { WhatsNew.home(health?.version, has: WhatsNew.machineHome) }

    /// Whether the tile gallery offers the Machine tile: once Quai Home said it can read its machine.
    var offersMachine: Bool { Self.offersMachine(home: health?.version, machine: machine) }

    nonisolated static func offersMachine(home version: String?, machine: Components.Schemas.Machine?) -> Bool {
        WhatsNew.home(version, has: WhatsNew.machineHome) && machine?.now != nil
    }

    /// Whether this Quai Home lists its download clients' torrents: the Transfers tile opens them.
    var listsTorrents: Bool { WhatsNew.home(health?.version, has: WhatsNew.torrentsHome) }

    /// Transfers' torrents, every few seconds while its screen follows them: a failure keeps what
    /// was shown, and is said only while there is nothing to show.
    func loadTorrents() async {
        do {
            torrents = try await requiredClient().listTorrents().ok.body.json
            didRead(\.torrents)
        } catch where error.isCancellation {
            return
        } catch {
            if torrents == nil { didFail(error, \.torrents) }
        }
    }

    /// Pauses a torrent, resumes it, or removes it from its download client with its files; then
    /// reads the torrents again, so its row says what it does now.
    func act(_ action: Components.Schemas.TorrentAction, on torrent: Components.Schemas.Torrent) async throws {
        guard let client = Components.Schemas.TorrentRef.ClientPayload(rawValue: torrent.client.rawValue) else { return }
        _ = try await requiredClient()
            .actOnTorrent(path: .init(action: action), body: .json(.init(client: client, instance: torrent.instance?.id, hash: torrent.hash))).noContent
        await loadTorrents()
    }

    /// A refusal can mean the job has already moved on. Read the queue again either way.
    func setJobPriority(_ change: Components.Schemas.JobPriorityChange) async throws {
        do {
            _ = try await requiredClient().setJobPriority(body: .json(change)).noContent
        } catch {
            await loadTorrents()
            throw error
        }
        await loadTorrents()
    }

    /// Read with the Home's other tiles; a failure keeps what was shown.
    func loadAlerts() async {
        if let read = try? await requiredClient().listAlerts().ok.body.json { alerts = read }
    }

    /// Reads the home's alert settings again, kept in `alertSettings`; a save made meanwhile wins.
    func loadAlertSettings() async throws {
        let read = try await alertSettingsSave.read { try await reading { try await $0.getAlertSettings().ok.body.json } }
        if let read { alertSettings = read }
    }

    /// Saves the home's alert settings, for every iPhone: shown at once, the alerts read again after. Not saved,
    /// what the home has is shown again.
    func saveAlertSettings(_ settings: Components.Schemas.AlertSettings) async throws {
        alertSettings = settings
        do {
            try await alertSettingsSave.save { _ = try await self.requiredClient().saveAlertSettings(body: .json(settings)).ok }
        } catch {
            try? await loadAlertSettings()
            throw error
        }
        await loadAlerts()
    }

    /// The *arr tests the indexers (proxies, download clients) its alert is about again; a test that
    /// passes clears an indexer's or a download client's failure, Prowlarr's health check (which
    /// Quai Home then runs) a proxy's, and the alert goes at the next read.
    func testAgain(_ alert: Components.Schemas.ActiveAlert) async throws {
        _ = try await requiredClient().testAlertAgain(path: .init(id: alert.id)).noContent
        await loadAlerts()
    }

    /// Gluetun stops its VPN and starts it again; running, the alert goes at the next read.
    func restartVpn(_ alert: Components.Schemas.ActiveAlert) async throws {
        _ = try await requiredClient().restartVpn(path: .init(id: alert.id)).noContent
        await loadAlerts()
        // The Home's VPN tile is the services'.
        await loadServices()
    }

    /// Docker restarts the service's container (GLOSSARY: Restart): answered once it has, the service is asked
    /// again, and its row restarts until it answers.
    func restart(_ item: ServiceState) async throws {
        _ = try await requiredClient().restartService(path: .init(service: item.id)).noContent
        await loadServices(now: true)
    }

    /// Whether Quai Home reaches this service, as the alerts say; unknown (not read yet, an older
    /// Cloud): yes, so nothing hides by mistake.
    func reaches(_ service: Components.Schemas.Service) -> Bool {
        alerts?.services?.contains(service) ?? true
    }

    /// Whether the home has a download client that seeds (a torrent client: SABnzbd and NZBGet, on Usenet, have no
    /// finished torrent to read); false until known.
    var hasSeedingClient: Bool { !seedingClientsReached.isEmpty }

    private var seedingClientsReached: [(Components.Schemas.Service, String)] {
        let names: [(Components.Schemas.Service, String)] = [
            (.qbittorrent, "qBittorrent"), (.transmission, "Transmission"), (.deluge, "Deluge"), (.rtorrent, "rTorrent"),
        ]
        return names.filter { alerts?.services?.contains($0.0) ?? false }
    }

    /// The home's instances (GLOSSARY) of a service, once its services are read.
    private func instances(of service: Components.Schemas.Service) -> [ServiceState] {
        services?.items.filter { $0.service.rawValue == service.rawValue } ?? []
    }

    /// The home's download client, by its name; in general words with several of them (a torrent is in
    /// one, Quai Home knows which) or when not known yet (the alerts not read).
    var downloadClientName: String {
        let reached = seedingClientsReached
        switch reached.count {
        case 0: return String(localized: "the download client")
        case 1:
            let instances = instances(of: reached[0].0)
            return instances.count > 1 ? String(localized: "their download client") : instances.first?.name ?? reached[0].1
        default: return String(localized: "their download client")
        }
    }
}
