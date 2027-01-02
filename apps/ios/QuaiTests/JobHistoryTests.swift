import Foundation
import Testing
@testable import Quai

struct JobHistoryTests {
    @Test func onlyAHomeThatListsJobHistoryOffersIt() {
        #expect(!WhatsNew.home(nil, has: WhatsNew.jobHistoryHome))
        #expect(!WhatsNew.home("3.62.1", has: WhatsNew.jobHistoryHome))
        #expect(!WhatsNew.home("3.63.0", has: WhatsNew.jobHistoryHome))
        #expect(WhatsNew.home("3.64.0", has: WhatsNew.jobHistoryHome))
    }

    @Test func aFailureWithoutACauseIsStillAFailedJob() {
        let job = HistoryJob(instance: .init(id: "sabnzbd", name: "News"), job: .init(id: "1", name: "One", failure: .unknown))
        #expect(job.outcome == .failed)
        #expect(job.resultLine == "Failed")
    }

    @Test func historyKeepsTheSameOrderAcrossPagesWhenDatesAreMissingOrTied() {
        let jobs = (1...26).map { Components.Schemas.PastJob(id: String($0), name: "Job", finishedAt: $0 == 1 ? nil : 100) }
        func order(_ jobs: [Components.Schemas.PastJob]) -> [String] {
            let read = Components.Schemas.JobHistory(clients: [.init(instance: .init(id: "sabnzbd", name: "News"), jobs: jobs)])
            return JobHistoryList(read, client: nil).matching(.all, search: "").map(\.id)
        }
        #expect(order(jobs) == order(jobs.reversed()))
        #expect(order(jobs).last == "sabnzbd:1")
    }

    @Test func historySearchFindsJobsBeyondTheFirstPage() {
        let jobs = (1...30).map { Components.Schemas.PastJob(id: String($0), name: "Job \($0)", finishedAt: Double($0)) }
        let read = Components.Schemas.JobHistory(clients: [.init(instance: .init(id: "nzbget", name: "News"), jobs: jobs)])
        let list = JobHistoryList(read, client: nil)
        #expect(list.matching(.all, search: "").first?.job.id == "30")
        #expect(list.matching(.all, search: "Job 2").last?.job.id == "2")
        #expect(list.matching(.failed, search: "").isEmpty)
    }

    @Test func severalSilentClientsAreNamedTogetherWithoutAnEmptyMessage() {
        let read = Components.Schemas.JobHistory(clients: [
            .init(instance: .init(id: "sabnzbd", name: "One")),
            .init(instance: .init(id: "sabnzbd-2", name: "Two")),
        ])
        let list = JobHistoryList(read, client: nil)
        #expect(list.unavailableLine == "One and Two didn't answer.")
        #expect(!list.jobs.showsEmptyMessage(for: [], unavailable: list.unavailableLine))
    }

    @Test func historySearchesEveryJobAndKeepsInstancesSeparate() {
        let read = Components.Schemas.JobHistory(clients: [
            .init(instance: .init(id: "sabnzbd", name: "One"), jobs: [
                .init(id: "1", name: "Été", finishedAt: 100),
            ]),
            .init(instance: .init(id: "sabnzbd-2", name: "Two"), jobs: [
                .init(id: "1", name: "Winter", finishedAt: 200, failure: .repair),
            ]),
            .init(instance: .init(id: "nzbget", name: "Three")),
        ])
        let list = JobHistoryList(read, client: nil)
        #expect(list.silent == ["Three"])
        #expect(list.jobs.map(\.id) == ["sabnzbd-2:1", "sabnzbd:1"])
        #expect(list.matching(.completed, search: " ete ").map(\.resultLine) == ["Completed"])
        #expect(list.matching(.failed, search: "").map(\.resultLine) == ["Repair failed"])
        let missing = list.matching(.failed, search: "été")
        #expect(list.jobs.showsEmptyMessage(for: missing, unavailable: list.unavailableLine))
        let silent = JobHistoryList(read, client: .init(service: .nzbget, answers: false))
        #expect(silent.unavailableLine == "Three didn't answer.")
        #expect(!silent.jobs.showsEmptyMessage(for: [], unavailable: silent.unavailableLine))
        let scoped = JobHistoryList(read, client: .init(service: .sabnzbd, answers: true))
        #expect(list.jobs.namesClient)
        #expect(!scoped.jobs.namesClient)
        #expect(scoped.silent.isEmpty)
        #expect(scoped.matching(.all, search: "").count == 1)
        #expect(scoped.matching(.failed, search: "Winter").isEmpty)
        #expect(list.matching(.failed, search: "Winter").map(\.id) == ["sabnzbd-2:1"])
    }
}
