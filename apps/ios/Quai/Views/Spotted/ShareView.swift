import SwiftUI

/// A Share's page (GLOSSARY: Share): what its link said, its Candidates, the most likely first, each
/// opening its title with Add or Request; its Clues and Spotarr's reasoning; how its Identification
/// went. Retry starts it again, Delete removes the Share for the whole home. Followed while it identifies.
struct ShareView: View {
    let id: String
    /// Where its link comes from: said until the Share is read.
    let source: String
    @Environment(Connection.self) private var connection
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var share: Components.Schemas.Share?
    /// Why it couldn't be read.
    @State private var failure: String?
    @State private var requests = TitleRequests()
    @State private var asking = Asking()
    @State private var retrying = false
    @State private var confirmsDelete = false

    private var identifying: Bool { share?.identification.isIdentifying == true }
    /// Read again every few seconds: only while its Identification is on its way, the app in front and nothing over the page.
    private var follows: Bool {
        identifying && scenePhase == .active && !retrying && !confirmsDelete && !requests.coversItsScreen
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
                if let failure {
                    MessageTile.failure(String(localized: "Can't load the share"), failure)
                }
                if let share {
                    page(share)
                } else if failure == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 20)
                }
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.bottom, Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .sheetBar(String(localized: "Share.noun", defaultValue: "Share"), subtitle: "")
        .task(id: id) {
            requests.requested = { _ in await connection.loadSpotted() }
            await load()
        }
        .task(id: follows) { await follow() }
        .titleRequests(requests)
        .failureAlert(asking)
        .sheet(isPresented: $retrying) {
            if let share {
                RetryIdentificationSheet(share: share) { self.share = $0 }
            }
        }
        .confirmationDialog("Delete this share?", isPresented: $confirmsDelete, titleVisibility: .visible) {
            Button("Delete", role: .destructive) { delete() }
        }
    }

    @ViewBuilder private func page(_ share: Components.Schemas.Share) -> some View {
        header(share)
        if share.identification.isIdentifying {
            Card {
                HStack(spacing: 10) {
                    ProgressView()
                    Text("Identifying").font(QuaiFont.bodyEmphasized).foregroundStyle(Palette.primaryText)
                }
            }
        }
        if let error = share.failure {
            MessageTile.failure(String(localized: "Nothing spotted"), error)
        }
        if let notice = requests.notice {
            MessageTile(title: requests.noticeTitle, message: notice, systemImage: "checkmark.circle.fill", color: Palette.ok)
        }
        candidates(share.candidates)
        ShareClues(share: share)
        ShareIdentification(share: share)
        buttons
    }

    /// The caption as the page's title, then where the link comes from, who posted it and when.
    private func header(_ share: Components.Schemas.Share) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(share.heading)
                .font(.system(.title2, weight: .bold))
                .foregroundStyle(Palette.primaryText)
                .lineLimit(3)
                .accessibilityAddTraits(.isHeader)
            Text(share.byline())
                .font(QuaiFont.subheadline)
                .foregroundStyle(Palette.secondaryText)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
    }

    /// The most likely first, with how sure Spotarr is, then the others.
    @ViewBuilder private func candidates(_ candidates: [Candidate]) -> some View {
        if let first = candidates.first {
            DetailHeading(title: String(localized: "Most likely"))
            row(first)
        }
        if candidates.count > 1 {
            DetailHeading(title: String(localized: "Other candidates"))
            ForEach(candidates.dropFirst(), id: \.title.id) { candidate in
                row(candidate)
            }
        }
    }

    /// A Candidate: a tap opens its title, as Search does; In library, or its Add or Request button.
    private func row(_ candidate: Candidate) -> some View {
        SearchResultRow(
            result: candidate.title,
            state: requests.state(of: candidate.title),
            busy: requests.isWorking(on: candidate.title),
            note: candidate.sure,
            request: { requests.request(candidate.title, in: connection) }
        )
        .contentShape(RoundedRectangle(cornerRadius: Metrics.cardRadius, style: .continuous))
        .onTapGesture { requests.open(candidate.title, in: connection) }
        .accessibilityAddTraits(.isButton)
    }

    private var buttons: some View {
        VStack(spacing: 10) {
            Button("Retry") { retrying = true }
                .buttonStyle(PillButtonStyle(prominent: false))
                .accessibilityIdentifier("share-retry")
            Button("Delete", role: .destructive) { confirmsDelete = true }
                .buttonStyle(PillButtonStyle(destructive: true))
                .accessibilityIdentifier("share-delete")
        }
        .disabled(asking.isWaiting)
        .padding(.top, 8)
    }

    private func load() async {
        do {
            share = try await connection.share(id)
            failure = nil
        } catch where error.isCancellation {
            return
        } catch {
            // A read that fails while following keeps the page as it was.
            if share == nil { failure = error.quaiMessage }
        }
    }

    /// Followed (GLOSSARY: Follow): the Share read again until its Identification ends.
    private func follow() async {
        guard follows else { return }
        await SpottedFollow.each { await load() }
    }

    private func delete() {
        asking.run(failing: String(localized: "Couldn't delete it")) {
            try await connection.deleteShare(id)
        } then: { _ in
            dismiss()
        }
    }
}

/// The Clues (GLOSSARY) Spotarr read in the link, those the top of the page doesn't already say (its
/// link, its subtitles), then its reasoning.
private struct ShareClues: View {
    let share: Components.Schemas.Share

    /// Each clue it has, in order. The caption is the page's title, the author under it.
    private var clues: [ShareFact] {
        ShareFact.given([(Self.linkName, share.url), (String(localized: "Subtitles"), share.clues.subtitles)])
    }

    /// The name of the clue that opens.
    private static let linkName = String(localized: "Link")

    /// The Share's link, when it is a web link: the only kind the page opens.
    private var link: URL? {
        share.url.flatMap(URL.init(string:)).flatMap { SpottedLimits.isWeb($0) ? $0 : nil }
    }

    var body: some View {
        if !clues.isEmpty {
            DetailHeading(title: String(localized: "Clues"))
            GroupedSection {
                ForEach(clues) { clue in
                    VStack(alignment: .leading, spacing: 4) {
                        Text(clue.name).font(QuaiFont.eyebrow).foregroundStyle(Palette.secondaryText)
                        if clue.name == Self.linkName, let link {
                            // The link opens where it comes from: the video, in its app.
                            Link(destination: link) {
                                Text(verbatim: SpottedSheet.shown(link))
                                    .font(QuaiFont.subheadline)
                                    .lineLimit(1)
                                    .truncationMode(.tail)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        } else {
                            Text(clue.text)
                                .font(QuaiFont.subheadline)
                                .foregroundStyle(Palette.primaryText)
                                .lineLimit(12)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 12)
                }
            }
        }
        if let reasoning = share.reasoning {
            DetailHeading(title: String(localized: "Reasoning"))
            Card {
                Text(reasoning)
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(Palette.primaryText)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// How the Identification went: its method, its effort, how long it took, the Hint it was given.
private struct ShareIdentification: View {
    let share: Components.Schemas.Share

    /// Each fact Spotarr gave, in order.
    private var facts: [ShareFact] {
        ShareFact.given([
            (String(localized: "Method"), share.methodLabel), (String(localized: "Effort"), share.effort?.label),
            (String(localized: "Took"), share.tookLabel), (String(localized: "Hint"), share.hint),
        ])
    }

    var body: some View {
        if !facts.isEmpty {
            DetailHeading(title: String(localized: "Identification"))
            GroupedSection {
                ForEach(facts) { fact in
                    ListRow(title: fact.name, value: fact.text)
                }
            }
        }
    }
}

/// One line of a Share's page: what it is ("Author") and what Spotarr gave for it.
private struct ShareFact: Identifiable {
    let name: String
    let text: String
    var id: String { name }

    /// Those Spotarr gave, in the order listed.
    static func given(_ all: [(String, String?)]) -> [ShareFact] {
        all.compactMap { pair in pair.1.map { ShareFact(name: pair.0, text: $0) } }
    }
}
