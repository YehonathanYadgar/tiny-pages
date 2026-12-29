import XCTest

final class Checks: XCTestCase {
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    let board = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    var out: String { "/tmp/shots/" + (ProcessInfo.processInfo.environment["DEVICE"] ?? "device") }

    func shot(_ name: String) {
        let png = XCUIScreen.main.screenshot().pngRepresentation
        try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
        try? png.write(to: URL(fileURLWithPath: "\(out)/\(name).png"))
    }
    func dump(_ app: XCUIApplication, _ name: String) {
        try? app.debugDescription.write(toFile: "\(out)/\(name).txt", atomically: true, encoding: .utf8)
    }
    func wait(_ s: Double) { Thread.sleep(forTimeInterval: s) }
    /// Taps a point given in screen points
    func tap(_ x: Double, _ y: Double) {
        board.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)).tap()
    }
    func press(_ app: XCUIApplication, _ labels: [String], _ time: Double = 8) -> Bool {
        let p = NSPredicate(format: "label IN %@ OR identifier IN %@", labels, labels)
        let e = app.descendants(matching: .any).matching(p).firstMatch
        guard e.waitForExistence(timeout: time) else { return false }
        if e.isHittable { e.tap() } else { e.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap() }
        return true
    }

    func test1Install() {
        continueAfterFailure = true
        XCUIDevice.shared.appearance = .light
        safari.launch(); wait(4); shot("00-safari")
        _ = press(safari, ["Continue", "Not Now"], 3)
        safari.open(URL(string: "https://yehonathanyadgar.github.io/tiny-pages/")!)
        wait(10); shot("01-page"); dump(safari, "01-page")
        if !press(safari, ["ShareButton", "Share"], 4) {
            _ = press(safari, ["MoreMenuButton", "PageMenuButton", "More", "Page Menu"], 4); wait(2); shot("02-menu"); dump(safari, "02-menu")
            _ = press(safari, ["ShareButton", "Share"], 4)
        }
        wait(3); shot("03-share"); dump(safari, "03-share")
        if !press(safari, ["Add to Home Screen"], 3) {
            _ = press(safari, ["View More", "More", "Show More"], 3); wait(2)
            if !press(safari, ["Add to Home Screen"], 3) { safari.swipeUp(); wait(2); _ = press(safari, ["Add to Home Screen"], 3) }
        }
        wait(3); shot("04-add"); dump(safari, "04-add")
        XCTAssertTrue(press(safari, ["Add"], 5), "no Add button"); wait(4)
        XCUIDevice.shared.press(.home); wait(2); shot("05-home")
        XCTAssertTrue(board.icons["Tiny pages"].waitForExistence(timeout: 5), "not on the Home Screen")
    }

    func open() {
        XCUIDevice.shared.press(.home); wait(1); XCUIDevice.shared.press(.home); wait(1.5)
        let icon = board.icons["Tiny pages"]
        for _ in 0..<3 where !(icon.exists && icon.isHittable) { board.swipeLeft(); wait(1) }
        icon.tap()
    }
    func screens(_ mode: String) {
        let w = Double(board.frame.width), h = Double(board.frame.height)
        print("SCREEN \(w)x\(h) iOS \(UIDevice.current.systemVersion)")
        open(); wait(0.7); shot("\(mode)-0-launch"); wait(5); shot("\(mode)-1-read")
        tap(w - 28, 174); wait(1); shot("\(mode)-2-settings")
        let c = board.coordinate(withNormalizedOffset: .zero)
        for _ in 0..<3 { c.withOffset(CGVector(dx: 60, dy: h / 2)).press(forDuration: 0.05, thenDragTo: c.withOffset(CGVector(dx: w - 90, dy: h / 2))) }
        wait(1.5); shot("\(mode)-3-settings-end")
        // Done, at the far end of the settings title row
        tap(w - 32, h - 100); wait(1)
        tap(w - 28, 129); wait(2); shot("\(mode)-4-library")
        tap(w / 2, 210); wait(2); shot("\(mode)-5-read-again")
        for _ in 0..<14 { tap(w / 2, h - 83); wait(0.35) }
        wait(1); shot("\(mode)-6-end")
    }
    func test2Light() { XCUIDevice.shared.appearance = .light; screens("light") }
    func test3Dark() { XCUIDevice.shared.appearance = .dark; screens("dark"); XCUIDevice.shared.appearance = .light }
}
