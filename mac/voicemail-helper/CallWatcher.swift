// Stays running (launchd keeps it alive) and shows an alert for each missed call from a recruiter.
// Clicking the alert dials through FaceTime / the iPhone.

import AppKit
import Foundation
import UserNotifications

final class CallWatcher: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
  private static let pollSeconds: TimeInterval = 5
  private static let seenFile = outDir.appendingPathComponent("watch-seen.json")
  private static let bookFile = outDir.appendingPathComponent("callers.json")
  private static let statusFile = "watch-status.json"
  /// NSApplication holds its delegate weakly.
  private static let shared = CallWatcher()

  private var seen: Set<String>?
  private var lastProblem: String??
  private let clock: DateFormatter = {
    let formatter = DateFormatter()
    formatter.dateStyle = .none
    formatter.timeStyle = .short
    return formatter
  }()

  static func runForever() -> Never {
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    app.delegate = shared
    app.run()
    exit(0)
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.requestAuthorization(options: [.alert, .sound]) { granted, error in
      DispatchQueue.main.async {
        self.notificationsAllowed = granted
        if let error { NSLog("Notifications: \(error)") }
        self.poll()
      }
    }
    if let data = try? Data(contentsOf: Self.seenFile), let ids = try? JSONDecoder().decode([String].self, from: data) {
      seen = Set(ids)
    }
    let timer = Timer(timeInterval: Self.pollSeconds, repeats: true) { _ in
      // A timer on the main run loop fires on the main thread; the compiler cannot know that.
      MainActor.assumeIsolated { self.poll() }
    }
    RunLoop.main.add(timer, forMode: .common)
  }

  private var notificationsAllowed: Bool?

  private func poll() {
    // Still waiting for the owner to answer macOS's prompt: an alert now would be lost.
    guard let notificationsAllowed else { return }
    guard notificationsAllowed else {
      return report("Notifications are off for JobbyVoicemail in System Settings.")
    }
    do {
      let calls = try CallStore.load(since: Date(timeIntervalSinceNow: -CallRules.window))
      guard let seen else {
        // First run: what is already in the history is old news.
        try remember(calls)
        return report(nil)
      }
      if calls.allSatisfy({ seen.contains($0.id) }) { return report(nil) }
      let book = try JSONDecoder().decode(CallerBook.self, from: Data(contentsOf: Self.bookFile)).callers
      for alert in CallRules.alerts(calls: calls, seen: seen, book: book, time: clock.string(from:)) { show(alert) }
      try remember(calls)
      report(nil)
    } catch {
      report("\(error)")
    }
  }

  /// Only ids still inside the window matter; older calls are never read again.
  private func remember(_ calls: [Call]) throws {
    let ids = calls.map(\.id)
    seen = Set(ids)
    try ensureDirectory(outDir)
    try JSONEncoder().encode(ids).write(to: Self.seenFile, options: .atomic)
  }

  private func show(_ alert: CallAlert) {
    let content = UNMutableNotificationContent()
    content.title = alert.title
    content.body = alert.body
    content.sound = .default
    content.userInfo = ["number": alert.number]
    // One alert per caller on screen: a second missed call replaces the first.
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "call-\(alert.number)", content: content, trigger: nil)) { error in
      if let error { NSLog("Alert not shown: \(error)") }
    }
  }

  /// Written only when it changes. Its own file: error.json belongs to the sweep's runs.
  private func report(_ problem: String?) {
    if let lastProblem, lastProblem == problem { return }
    lastProblem = .some(problem)
    try? write(Self.statusFile, ["at": isoFormatter.string(from: Date()), "ok": problem == nil, "problem": problem ?? ""])
    guard let problem, notificationsAllowed == true else { return }
    // A watcher that fails quietly looks exactly like no calls.
    let content = UNMutableNotificationContent()
    content.title = "Jobby call alerts have stopped"
    content.body = problem
    UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: "problem", content: content, trigger: nil))
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
    done([.banner, .list, .sound])
  }

  nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    if response.actionIdentifier == UNNotificationDefaultActionIdentifier,
      let number = response.notification.request.content.userInfo["number"] as? String,
      let url = URL(string: "tel:+1\(number)")
    {
      // macOS asks before it dials.
      NSWorkspace.shared.open(url)
    }
    done()
  }
}
