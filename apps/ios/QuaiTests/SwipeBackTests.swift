import Testing
import UIKit
@testable import Quai

@MainActor
struct SwipeBackTests {
    @Test func bothPopGesturesAreDelegatedToTheStack() {
        let stack = UINavigationController(rootViewController: UIViewController())
        stack.loadViewIfNeeded()
        #expect(stack.interactivePopGestureRecognizer?.delegate === stack)
        #expect(stack.interactiveContentPopGestureRecognizer?.delegate === stack)
    }

    @Test func aRootPageCannotSwipeBack() throws {
        let stack = UINavigationController(rootViewController: UIViewController())
        let swipe = try #require(stack.interactivePopGestureRecognizer)
        #expect(!stack.gestureRecognizerShouldBegin(swipe))
    }

    @Test func aRootPageLetsEveryOtherGestureBegin() {
        let stack = UINavigationController(rootViewController: UIViewController())
        #expect(stack.gestureRecognizerShouldBegin(UILongPressGestureRecognizer()))
        #expect(stack.gestureRecognizerShouldBegin(UIPanGestureRecognizer()))
    }

    @Test func aPushedPageSwipesBack() throws {
        let stack = UINavigationController(rootViewController: UIViewController())
        stack.pushViewController(UIViewController(), animated: false)
        let swipe = try #require(stack.interactivePopGestureRecognizer)
        #expect(stack.gestureRecognizerShouldBegin(swipe))
    }
}
