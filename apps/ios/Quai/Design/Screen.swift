import SwiftUI

/// A page: dark background, the large header, then the content, scrolling together. A tab's root
/// has no navigation bar; a pushed page keeps the system's, for its back button and the swipe back
/// from the edge and from anywhere on the page, which UIKit turns off once the bar is hidden.
struct Screen<Header: View, Content: View>: View {
    /// The root of a sheet's own stack: presented, yet with nothing to go back to, so no bar either.
    var isSheetRoot = false
    /// Each view of the content a row of a List, so a row can take `swipeActions` (only a List's
    /// rows can): laid out as the plain page, the List's own look taken away.
    var swipeableRows = false
    /// The content is at least as tall as the page: a view of it that takes the room left (the Home's
    /// Edit Home) stays at the page's foot, however short the rest.
    var fillsPage = false
    @ViewBuilder var header: Header
    @ViewBuilder var content: Content
    /// True on a pushed page, and on a sheet's root: SwiftUI tells the two apart no further.
    @Environment(\.isPresented) private var isPresented
    @State private var topSafeArea: CGFloat = 0
    /// The page's height, between what iOS keeps at the top and the tab bar.
    @State private var pageHeight: CGFloat = 0

    private var headerClearance: CGFloat { Metrics.headerClearance(safeArea: topSafeArea, inSheet: isSheetRoot) }

    var body: some View {
        Group {
            if swipeableRows { rows } else { page }
        }
        .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { topSafeArea = $0 }
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { pageHeight = $0 }
        .scrollIndicators(.hidden)
        .background(Palette.background.ignoresSafeArea())
        // The content scrolls under a blurred status bar, never through the clock.
        .overlay(alignment: .top) {
            Rectangle()
                .fill(.ultraThinMaterial)
                .overlay(Palette.background.opacity(0.6))
                .frame(height: 0)
                .ignoresSafeArea(edges: .top)
                .allowsHitTesting(false)
        }
        .toolbar(isPresented && !isSheetRoot ? .visible : .hidden, for: .navigationBar)
        .toolbarBackground(.hidden, for: .navigationBar)
    }

    private var page: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Metrics.tileSpacing) {
                header
                content
            }
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, headerClearance)
            .padding(.bottom, Metrics.tabBarClearance)
            .frame(minHeight: fillsPage ? pageHeight : nil, alignment: .top)
        }
    }

    private var rows: some View {
        List {
            // A Group's modifiers reach each of its views: every row, the header's too.
            Group {
                header
                content
            }
            .listRowInsets(EdgeInsets(top: 0, leading: Metrics.gutter, bottom: 0, trailing: Metrics.gutter))
            .listRowBackground(Color.clear)
            .listRowSeparator(.hidden)
        }
        .listStyle(.plain)
        .listRowSpacing(Metrics.tileSpacing)
        .scrollContentBackground(.hidden)
        .contentMargins(.top, headerClearance, for: .scrollContent)
        .contentMargins(.bottom, Metrics.tabBarClearance, for: .scrollContent)
    }
}

extension View {
    /// A sheet's bar, as iOS draws it: the title and its subtitle inline, the system's close button
    /// beside them. It stays put while the sheet scrolls; a swipe down closes the sheet too.
    func sheetBar(_ title: String, subtitle: String) -> some View {
        modifier(SheetBar(title: title, subtitle: subtitle))
    }
}

/// The stack `sheetBar` puts the sheet in: it is what gives the sheet a navigation bar.
private struct SheetBar: ViewModifier {
    let title: String
    let subtitle: String
    // Read outside the stack: the sheet's own dismiss, not a page's pop.
    @Environment(\.dismiss) private var dismiss

    func body(content: Content) -> some View {
        NavigationStack {
            content
                .navigationTitle(title)
                .navigationSubtitle(subtitle)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button(role: .close) { dismiss() }
                    }
                }
        }
    }
}
