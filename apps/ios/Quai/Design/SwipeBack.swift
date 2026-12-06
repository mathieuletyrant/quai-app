import ObjectiveC
import UIKit

/// The swipe back, from the edge and (iOS 26) from anywhere on the page, on every pushed page.
///
/// `Screen` hides the navigation bar to draw its own back button, and UIKit's own delegate then
/// refuses both pop gestures. Each gets a `SwipeBack` in front of that delegate instead.
extension UINavigationController {
    override open func viewDidLoad() {
        super.viewDidLoad()
        let swipes = [interactivePopGestureRecognizer, interactiveContentPopGestureRecognizer].compactMap(\.self)
        let delegates = swipes.map { SwipeBack(of: self, behind: $0.delegate) }
        for (swipe, delegate) in zip(swipes, delegates) { swipe.delegate = delegate }
        // A recognizer holds its delegate weakly: the stack keeps them.
        objc_setAssociatedObject(self, &SwipeBack.kept, delegates, .OBJC_ASSOCIATION_RETAIN_NONATOMIC)
    }
}

/// The delegate of one pop gesture of a stack. On a pushed page it lets the swipe begin. Everything
/// else is UIKit's own delegate's to answer, as if Quai weren't there: whether a swipe begins on a
/// root page (there, one that began would freeze the stack), and how the swipe lives with the other
/// gestures of the page (a tile dragged on the Home needs what UIKit says there).
final class SwipeBack: NSObject {
    fileprivate nonisolated(unsafe) static var kept: UInt8 = 0

    private unowned let stack: UINavigationController
    /// UIKit's delegate of the gesture, kept here: the gesture, which held it weakly, no longer names it.
    private let system: NSObject?

    init(of stack: UINavigationController, behind system: (any UIGestureRecognizerDelegate)?) {
        self.stack = stack
        self.system = system as? NSObject
    }

    // swiftlint:disable:next implicitly_unwrapped_optional - NSObject's own signature
    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || system?.responds(to: selector) == true
    }

    // swiftlint:disable:next implicitly_unwrapped_optional - NSObject's own signature
    override func forwardingTarget(for _: Selector!) -> Any? { system }
}

extension SwipeBack: UIGestureRecognizerDelegate {
    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        guard stack.viewControllers.count > 1 else {
            return (system as? any UIGestureRecognizerDelegate)?.gestureRecognizerShouldBegin?(recognizer) ?? true
        }
        return stack.transitionCoordinator == nil
    }
}
