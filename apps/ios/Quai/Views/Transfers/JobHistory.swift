import Foundation

enum JobResult: CaseIterable {
    case all, completed, failed

    var title: String {
        switch self {
        case .all: String(localized: "All.jobs", defaultValue: "All")
        case .completed: String(localized: "Completed.jobs", defaultValue: "Completed")
        case .failed: String(localized: "Failed.jobs", defaultValue: "Failed")
        }
    }
}

struct HistoryJob: TransferItem {
    let instance: Components.Schemas.ServiceInstance
    let job: Components.Schemas.PastJob
    var clientId: String { instance.id }
    var id: String { "\(clientId):\(job.id)" }

    var name: String { job.name }
    var outcome: JobResult { job.failure == nil ? .completed : .failed }

    var resultLine: String {
        switch job.failure {
        case nil: String(localized: "Completed.job", defaultValue: "Completed")
        case .repair: String(localized: "Repair failed")
        case .unpack: String(localized: "Unpacking failed")
        case .move: String(localized: "Move failed")
        case .script: String(localized: "Script failed")
        case .space: String(localized: "Not enough disk space")
        case .download: String(localized: "Download failed")
        case .unknown: JobResult.failed.title
        }
    }
}

struct JobHistoryList {
    let jobs: [HistoryJob]
    let silent: [String]

    var unavailableLine: String? {
        guard !silent.isEmpty else { return nil }
        if silent.count == 1 { return String(localized: "\(silent[0]) didn't answer.") }
        let names = silent.formatted(.list(type: .and))
        return String(localized: "Silent.clients", defaultValue: "\(names) didn't answer.")
    }

    init(_ read: Components.Schemas.JobHistory?, client: ServiceState?) {
        let clients = read?.clients.filter { client == nil || $0.instance.id == client?.id } ?? []
        silent = clients.compactMap { $0.jobs == nil ? $0.instance.name : nil }
        jobs = clients.flatMap { client in
            (client.jobs ?? []).map { HistoryJob(instance: client.instance, job: $0) }
        }.sorted { one, other in
            let first = one.job.finishedAt ?? 0, second = other.job.finishedAt ?? 0
            return first == second ? one.id < other.id : first > second
        }
    }

    func matching(_ result: JobResult, search: String) -> [HistoryJob] {
        let text = search.trimmingCharacters(in: .whitespacesAndNewlines)
        return jobs.filter {
            (result == .all || $0.outcome == result) &&
                (text.isEmpty || $0.name.localizedStandardContains(text))
        }
    }
}
