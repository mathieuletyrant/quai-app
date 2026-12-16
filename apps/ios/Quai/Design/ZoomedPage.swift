import SwiftUI
import UIKit

extension View {
    /// A pushed page that grows out of the view marked `matchedTransitionSource` with `source`, and goes
    /// back into it. A pull still refreshes it: see `PullKeeper`.
    func zooms(from source: some Hashable, in namespace: Namespace.ID) -> some View {
        background { PullKeeper().accessibilityHidden(true) }
            .navigationTransition(.zoom(sourceID: source, in: namespace))
    }
}

/// Turns off the zoom's swipe down, which closes the page where a pull should refresh it. The back
/// button, the swipe back and the pinch stay. SwiftUI has no option for it (`interactiveDismissDisabled`
/// changes nothing on a pushed page), so the gesture is found by UIKit's name for it: should an iOS
/// rename it, a pull closes the page again, and `ZoomedPageTests` fails.
private struct PullKeeper: UIViewControllerRepresentable {
    func makeUIViewController(context _: Context) -> Keeper { Keeper() }
    func updateUIViewController(_: Keeper, context _: Context) {}

    final class Keeper: UIViewController {
        override func viewIsAppearing(_ animated: Bool) {
            super.viewIsAppearing(animated)
            keepPull()
        }

        /// Again once the page is in: the zoom may add its gestures after it starts.
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            keepPull()
        }

        private func keepPull() {
            for ancestor in sequence(first: view as UIView, next: \.superview) {
                for gesture in ancestor.gestureRecognizers ?? [] where gesture.name?.hasSuffix("ZoomInteractiveDismissSwipeDown") == true {
                    gesture.isEnabled = false
                }
            }
        }
    }
}
