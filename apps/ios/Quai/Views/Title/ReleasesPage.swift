import SwiftUI

/// The releases the indexers have for a title: sort them, open one, grab one.
struct ReleasesPage: View {
    @Bindable var interactive: InteractiveSearch
    let grabbed: () -> Void
    @Environment(\.dismiss) private var dismiss
    @AppStorage(ReleaseSort.storageKey) private var sort = ReleaseSort.best
    @State private var opened: Release?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let failure = interactive.failure {
                    MessageTile.failure(failure.title, failure.message)
                }
                if let releases = interactive.releases {
                    found(releases)
                } else if interactive.failure == nil {
                    VStack(spacing: 10) {
                        ProgressView()
                        Text("Asking the indexers…")
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.secondaryText)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.top, 40)
                }
            }
            // The whole width whatever is in it: the page is as wide as its content, a line alone would narrow it.
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .toolbar {
            if interactive.releases?.items.isEmpty == false {
                ToolbarItem(placement: .topBarLeading) { sortMenu }
            }
        }
        .navigationDestination(item: $opened) { ReleasePage(release: $0, interactive: interactive, done: done) }
        .sheetBar(String(localized: "Releases"), subtitle: interactive.title)
        .onAppear { interactive.start() }
        .alert(
            "Grab it anyway?",
            isPresented: Binding(get: { interactive.confirming != nil }, set: { if !$0 { interactive.confirming = nil } }),
            presenting: interactive.confirming
        ) { release in
            Button("Grab") { interactive.grab(release, done: done) }
            Button("Cancel", role: .cancel) {}
        } message: { release in
            Text(interactive.releases?.question(grabbing: release, from: interactive.serviceName) ?? "")
        }
    }

    private var sortMenu: some View {
        Menu {
            Picker("Sort by", selection: $sort) {
                ForEach(ReleaseSort.allCases) { Label($0.label, systemImage: $0.systemImage).tag($0) }
            }
            Toggle("Hide rejected", systemImage: "hand.raised", isOn: $interactive.hidesRejected)
        } label: {
            Label("Sort by \(sort.label)", systemImage: "arrow.up.arrow.down").labelStyle(.iconOnly)
        }
        .accessibilityIdentifier("sort-releases")
    }

    @ViewBuilder private func found(_ releases: Releases) -> some View {
        let shown = interactive.shown(by: sort)
        if releases.items.isEmpty {
            MessageTile(
                title: releases.packsNotice?.title ?? String(localized: "No release found"),
                message: releases.packsNotice?.reason ?? String(localized: "No indexer has it right now."),
                systemImage: "magnifyingglass",
                color: Palette.downloads
            )
        } else {
            VStack(alignment: .leading, spacing: 4) {
                Text(releases.line(shown: shown.count, by: sort))
                if let notice = releases.packsNotice { Text("\(notice.title). \(notice.reason)") }
            }
            .font(QuaiFont.caption)
            .foregroundStyle(Palette.secondaryText)
            .padding(.horizontal, 4)
            if interactive.hidesRejected {
                FilterChip(title: String(localized: "Rejected hidden")) { interactive.hidesRejected = false }
            }
            if shown.isEmpty || !releases.sharedRejections.isEmpty, let all = releases.allRejected(by: interactive.serviceName) {
                MessageTile(title: all.title, message: all.reason, systemImage: "hand.raised", color: Palette.wantedText)
            }
            if shown.isEmpty {
                Button("Show \(releases.items.count) releases") { interactive.hidesRejected = false }
                    .buttonStyle(PillButtonStyle(prominent: false))
            } else {
                list(shown, of: releases)
            }
        }
    }

    /// Lazy: an indexer can answer hundreds.
    private func list(_ shown: [Release], of releases: Releases) -> some View {
        let shared = releases.sharedRejections
        return LongGroupedSection(items: shown) { release in
            ReleaseRow(
                release: release,
                rejection: release.rejection(besides: shared),
                greysGrab: releases.greysGrab(of: release),
                grabbing: interactive.grabbing == release.guid,
                open: { opened = release },
                grab: { interactive.pick(release, done: done) }
            )
            .disabled(interactive.grabbing != nil)
        }
    }

    private func done() {
        grabbed()
        dismiss()
    }
}

/// One release: what tells it from the others, its quality, score and freeleech, its figures, where from, and why it
/// alone is rejected. A tap opens its page; Grab at its end.
private struct ReleaseRow: View {
    let release: Release
    let rejection: String?
    let greysGrab: Bool
    let grabbing: Bool
    let open: () -> Void
    let grab: () -> Void

    var body: some View {
        HStack(spacing: 8) {
            Button(action: open) {
                VStack(alignment: .leading, spacing: 6) {
                    Text(release.ownName)
                        .accessibilityLabel(release.title)
                        .scaledFont(15, weight: .semibold)
                        .foregroundStyle(Palette.primaryText)
                        .multilineTextAlignment(.leading)
                        .lineLimit(3)
                    ReleaseBadges(release: release)
                    FlowLayout(spacing: 14) {
                        ForEach(release.figures, id: \.systemImage) { figure in
                            HStack(spacing: 4) {
                                Image(systemName: figure.systemImage).imageScale(.small).foregroundStyle(Palette.tertiaryText)
                                Text(figure.value).foregroundStyle(Palette.primaryText).monospacedDigit()
                            }
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(figure.spoken)
                        }
                    }
                    .font(.system(.footnote, weight: .medium))
                    Text(release.origin)
                        .font(QuaiFont.caption)
                        .foregroundStyle(Palette.secondaryText)
                        .oneLineUnlessLarge()
                    if let rejection {
                        Text(rejection)
                            .font(QuaiFont.caption)
                            .foregroundStyle(Palette.wantedText)
                            .multilineTextAlignment(.leading)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
                .accessibilityElement(children: .combine)
            }
            .buttonStyle(.plain)
            Button(action: grab) {
                Group {
                    if grabbing {
                        ProgressView()
                    } else {
                        Image(systemName: "arrow.down.circle.fill")
                            .font(.system(size: 28))
                            .symbolRenderingMode(.hierarchical)
                            .foregroundStyle(greysGrab ? Palette.secondaryText : Palette.accent)
                    }
                }
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Grab \(release.title)")
        }
        .padding(.leading, 14)
        .padding(.trailing, 8)
        .padding(.vertical, 12)
    }
}

/// A release's quality, its score and whether it is freeleech, side by side.
private struct ReleaseBadges: View {
    let release: Release

    var body: some View {
        FlowLayout(spacing: 6) {
            badge(release.quality, color: Palette.secondaryText)
            if let score = release.signedScore {
                badge(score, color: scoreColor).accessibilityLabel("Score \(score)")
            }
            if let freeleech = release.freeleechLabel { badge(freeleech, color: Palette.releases) }
        }
    }

    private var scoreColor: Color {
        let score = release.customFormatScore ?? 0
        return score > 0 ? Palette.ok : score < 0 ? Palette.alert : Palette.secondaryText
    }

    private func badge(_ text: String, color: Color) -> some View {
        Badge(text: text, fill: color == Palette.secondaryText ? Palette.raised : color.opacity(0.18), color: color)
    }
}

/// One release's page: its whole name, all that is known of it, its page on the indexer's site, and Grab.
struct ReleasePage: View {
    let release: Release
    let interactive: InteractiveSearch
    let done: () -> Void
    @Environment(\.openURL) private var openURL

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 12) {
                if let failure = interactive.failure {
                    MessageTile.failure(failure.title, failure.message)
                }
                Card(spacing: 10) {
                    Text(release.title.breakingAfterDots)
                        .accessibilityLabel(release.title)
                        .font(QuaiFont.headline)
                        .foregroundStyle(Palette.primaryText)
                        .textSelection(.enabled)
                    ReleaseBadges(release: release)
                }
                if release.rejected {
                    MessageTile(
                        title: String(localized: "\(interactive.serviceName) rejected it"),
                        message: release.rejection(besides: []) ?? "",
                        systemImage: "hand.raised",
                        color: Palette.wantedText
                    )
                }
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 10), count: 2), spacing: 10) {
                    ForEach(release.measures, id: \.name) { measure in
                        Card(spacing: 2) {
                            Text(measure.name).font(QuaiFont.caption).foregroundStyle(Palette.secondaryText)
                            Text(measure.value).font(QuaiFont.headline).foregroundStyle(Palette.primaryText).monospacedDigit()
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
                GroupedSection {
                    ForEach(release.details, id: \.name) { detail in
                        ListRow(title: detail.name) {
                            Text(detail.value).multilineTextAlignment(.trailing).padding(.vertical, 12)
                        }
                    }
                }
            }
            .padding(Metrics.gutter)
        }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        .safeAreaInset(edge: .bottom) { buttons }
        .navigationTitle(String(localized: "Release"))
        .navigationSubtitle(interactive.title)
        .navigationBarTitleDisplayMode(.inline)
    }

    private var buttons: some View {
        VStack(spacing: 10) {
            if let page = release.page {
                Button { openURL(page) } label: {
                    Label("Open on \(release.indexerName)", systemImage: "arrow.up.right.square")
                }
                .buttonStyle(PillButtonStyle(prominent: false))
            }
            Button { interactive.pick(release, done: done) } label: {
                if interactive.grabbing == release.guid {
                    ProgressView().tint(Palette.onAccent)
                } else {
                    Label("Grab", systemImage: "arrow.down")
                }
            }
            .buttonStyle(PillButtonStyle())
            .disabled(interactive.grabbing != nil)
        }
        .padding(.horizontal, Metrics.gutter)
        .padding(.vertical, 10)
    }
}
