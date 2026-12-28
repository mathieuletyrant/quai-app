import SwiftUI

/// Under the Home's title, only when something needs you: a glass button per count, opening the
/// screen that lists it. All three on one line: at their full size when they fit, tighter when they
/// don't (three counts on a narrow iPhone, a count in two digits), and stacked only as a last resort
/// (large text).
struct HomeCountsRow: View {
    let counts: [HomeCount]

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { buttons(.subheadline, symbolHeight: 15) }
            HStack(spacing: 6) { buttons(.footnote, symbolHeight: 13) }.controlSize(.small)
            VStack(alignment: .leading, spacing: 8) { buttons(.subheadline, symbolHeight: 15) }
        }
        .padding(.horizontal, 4)
    }

    private func buttons(_ style: Font.TextStyle, symbolHeight: CGFloat) -> some View {
        ForEach(counts) { count in
            NavigationLink {
                destination(count)
            } label: {
                Label {
                    Text(count.label)
                        .foregroundStyle(Palette.primaryText)
                } icon: {
                    Image(systemName: count.systemImage)
                        .foregroundStyle(count.color)
                        // The text's line alone sets the height: a symbol taller than another (the wrench)
                        // would make its button taller too.
                        .frame(height: symbolHeight)
                }
                .font(.system(style, weight: .semibold))
                .monospacedDigit()
                .lineLimit(1)
            }
            .buttonStyle(.glass)
            .fixedSize()
        }
    }

    @ViewBuilder private func destination(_ count: HomeCount) -> some View {
        switch count {
        case .toFix: FixesView()
        case .requests: RequestsView()
        case .alerts: AlertsView()
        }
    }
}
