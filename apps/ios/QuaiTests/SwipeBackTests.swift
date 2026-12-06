import Testing
import UIKit
@testable import Quai

@MainActor
struct SwipeBackTests {
    @Test func bothPopGesturesAnswerToASwipeBack() {
        let stack = UINavigationController(rootViewController: UIViewController())
        stack.loadViewIfNeeded()
        #expect(stack.interactivePopGestureRecognizer?.delegate is SwipeBack)
        #expect(stack.interactiveContentPopGestureRecognizer?.delegate is SwipeBack)
        #expect(stack.interactivePopGestureRecognizer?.delegate !== stack.interactiveContentPopGestureRecognizer?.delegate)
    }

    @Test func aPushedPageSwipesBackWhateverUIKitSays() {
        let stack = UINavigationController(rootViewController: UIViewController())
        stack.pushViewController(UIViewController(), animated: false)
        let system = SystemDelegate(begins: false)
        #expect(SwipeBack(of: stack, behind: system).gestureRecognizerShouldBegin(UIPanGestureRecognizer()))
        #expect(system.asked == 0)
    }

    @Test(arguments: [true, false]) func aRootPageBeginsWhatUIKitBegins(begins: Bool) {
        let stack = UINavigationController(rootViewController: UIViewController())
        let system = SystemDelegate(begins: begins)
        #expect(SwipeBack(of: stack, behind: system).gestureRecognizerShouldBegin(UIPanGestureRecognizer()) == begins)
        #expect(system.asked == 1)
    }

    @Test func aRootPageWithoutUIKitsDelegateLetsAGestureBegin() {
        let stack = UINavigationController(rootViewController: UIViewController())
        #expect(SwipeBack(of: stack, behind: nil).gestureRecognizerShouldBegin(UIPanGestureRecognizer()))
    }

    /// How the swipe lives with the page's other gestures stays UIKit's answer: a recognizer asks
    /// its delegate by selector, and gets UIKit's delegate for each one a `SwipeBack` doesn't have.
    @Test func everyOtherQuestionGoesToUIKitsDelegate() {
        let stack = UINavigationController(rootViewController: UIViewController())
        let system = SystemDelegate(begins: true)
        let swipeBack = SwipeBack(of: stack, behind: system)
        let together = #selector(UIGestureRecognizerDelegate.gestureRecognizer(_:shouldRecognizeSimultaneouslyWith:))
        #expect(swipeBack.responds(to: together))
        #expect(swipeBack.forwardingTarget(for: together) as? SystemDelegate === system)
        let unanswered = #selector(UIGestureRecognizerDelegate.gestureRecognizer(_:shouldRequireFailureOf:))
        #expect(!swipeBack.responds(to: unanswered))
    }
}

/// UIKit's own delegate of a pop gesture, as far as a `SwipeBack` knows it.
private final class SystemDelegate: NSObject, UIGestureRecognizerDelegate {
    private let begins: Bool
    private(set) var asked = 0

    init(begins: Bool) { self.begins = begins }

    func gestureRecognizerShouldBegin(_: UIGestureRecognizer) -> Bool {
        asked += 1
        return begins
    }

    func gestureRecognizer(_: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith _: UIGestureRecognizer) -> Bool { true }
}
