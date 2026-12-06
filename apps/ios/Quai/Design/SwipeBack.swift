import UIKit

/// The swipe back, from the edge and (iOS 26) from anywhere on the page, on every pushed page.
///
/// `Screen` hides the navigation bar to draw its own back button, and UIKit then refuses both pop
/// gestures. Becoming their delegate lets them begin again, only when there is a page to go back to
/// (on a root, a swipe would freeze the stack). It rules on those two gestures only: any other
/// recognizer that asks the stack (a tile dragged on the Home, a root page) begins as it would have.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
        interactiveContentPopGestureRecognizer?.delegate = self
    }

    public func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        let swipesBack = recognizer === interactivePopGestureRecognizer
            || recognizer === interactiveContentPopGestureRecognizer
        guard swipesBack else { return true }
        return viewControllers.count > 1 && transitionCoordinator == nil
    }
}
