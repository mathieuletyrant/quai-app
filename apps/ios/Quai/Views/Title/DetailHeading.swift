import SwiftUI

/// A section of a title's page: its name in bold.
struct DetailHeading: View {
    let title: String

    var body: some View {
        Text(title)
            .font(.system(.title3, weight: .bold))
            .foregroundStyle(Palette.primaryText)
            .accessibilityAddTraits(.isHeader)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 4)
            .padding(.top, 8)
    }
}
