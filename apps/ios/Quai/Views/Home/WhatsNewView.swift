import SwiftUI

/// What's new (GLOSSARY): a few novelties in a sheet as tall as they are, and one button to close it.
struct WhatsNewView: View {
    let novelties: [Novelty]
    @Environment(\.dismiss) private var dismiss
    @State private var contentHeight: CGFloat = 0
    @State private var footHeight: CGFloat = 0

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 28) {
                Text("What's new")
                    .font(QuaiFont.largeTitle)
                    .foregroundStyle(Palette.primaryText)
                    .accessibilityAddTraits(.isHeader)
                ForEach(novelties) { NoveltyRow(novelty: $0) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 28)
            .padding(.top, 36)
            .padding(.bottom, 20)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { contentHeight = $0 }
        }
        .scrollIndicators(.hidden)
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaBar(edge: .bottom) {
            Button("Done") { dismiss() }
                .buttonStyle(PillButtonStyle())
                .accessibilityIdentifier("whats-new-done")
                .padding(.horizontal, 28)
                .padding(.vertical, 12)
                .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { footHeight = $0 }
        }
        .background(Palette.background.ignoresSafeArea())
        .presentationDetents(contentHeight > 0 ? [.height(contentHeight + footHeight)] : [.medium])
        .presentationDragIndicator(.visible)
        .tint(.quaiAccent)
    }
}

private struct NoveltyRow: View {
    let novelty: Novelty

    var body: some View {
        HStack(alignment: .top, spacing: 16) {
            Image(systemName: novelty.systemImage)
                .font(.system(.title2, weight: .semibold))
                .foregroundStyle(Palette.accent)
                .frame(minWidth: 36)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(novelty.title).font(QuaiFont.headline).foregroundStyle(Palette.primaryText)
                Text(novelty.line).font(QuaiFont.subheadline).foregroundStyle(Palette.secondaryText)
            }
            .fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Settings' row that opens What's new again, under the app's version.
struct WhatsNewRow: View {
    @Environment(Connection.self) private var connection
    @State private var opened = false
    private let seen = SeenNovelties(defaults: .standard)

    private var homeVersion: String? { connection.health?.version }

    var body: some View {
        let novelties = WhatsNew.current.latest(homeVersion: homeVersion)
        if !novelties.isEmpty {
            Button { opened = true } label: {
                ListRow(title: String(localized: "What's new"), chevron: true)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("whats-new")
            .sheet(isPresented: $opened, onDismiss: { seen.add(WhatsNew.current.available(homeVersion: homeVersion)) }, content: {
                WhatsNewView(novelties: novelties)
            })
        }
    }
}
