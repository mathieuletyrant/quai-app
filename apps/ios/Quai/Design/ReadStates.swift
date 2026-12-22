import SwiftUI

/// The states of a screen's read, the same on every screen: why it couldn't be read, what the screen says over its
/// list (`notes`), then a spinner until it answers, or `empty` when it has nothing to list. The list comes after.
struct ReadStates<Value, Notes: View, Empty: View>: View {
    @Environment(Connection.self) private var connection
    let read: KeyPath<Connection, Value?>
    /// "Can't load the list".
    let failing: String
    let isEmpty: Bool
    let notes: Notes
    let empty: Empty

    init(
        _ read: KeyPath<Connection, Value?>,
        failing: String,
        isEmpty: Bool,
        @ViewBuilder notes: () -> Notes,
        @ViewBuilder empty: () -> Empty
    ) {
        self.read = read
        self.failing = failing
        self.isEmpty = isEmpty
        self.notes = notes()
        self.empty = empty()
    }

    var body: some View {
        if let failure = connection.failure(of: read) {
            MessageTile.failure(failing, failure)
        }
        notes
        if connection.awaits(read) {
            ScreenLoading()
        } else if connection[keyPath: read] != nil, isEmpty {
            empty
        }
    }
}

extension ReadStates where Notes == EmptyView {
    init(_ read: KeyPath<Connection, Value?>, failing: String, isEmpty: Bool, @ViewBuilder empty: () -> Empty) {
        self.init(read, failing: failing, isEmpty: isEmpty, notes: { EmptyView() }, empty: empty)
    }
}
