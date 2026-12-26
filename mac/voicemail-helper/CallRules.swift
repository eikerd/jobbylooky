// Which calls deserve an alert. No macOS frameworks here, so it can be tested anywhere.

import Foundation

struct Call {
  let id: String
  let number: String
  let date: Date
  let duration: Double
  let answered: Bool
  let outgoing: Bool
}

/// One entry of callers.json, written by mac/caller-book.mjs.
struct Caller: Codable, Equatable {
  let number: String
  let who: String
  let name: String
  let firm: String
  let role: String
  let detail: String
}

struct CallerBook: Codable {
  let callers: [String: Caller]
}

struct CallAlert: Equatable {
  let number: String
  let title: String
  let body: String
}

enum CallRules {
  /// How far back a call can arrive (iCloud delay, a sleeping Mac) and still raise an alert.
  static let window: TimeInterval = 86400

  /// A caller ID as 10 digits, or nil. A country code other than +1 is never a US number.
  static func digits(_ value: String) -> String? {
    let text = value.trimmingCharacters(in: .whitespaces)
    let all = text.filter { $0.isASCII && $0.isNumber }
    if text.hasPrefix("+") && !(all.count == 11 && all.hasPrefix("1")) { return nil }
    let ten = all.count == 11 && all.hasPrefix("1") ? String(all.dropFirst()) : all
    guard ten.count == 10, let first = ten.first, first >= "2" else { return nil }
    return ten
  }

  /// One alert per known caller among `calls` not in `seen`, unless the owner has spoken to them
  /// since. Outgoing, answered and unknown numbers (loan spam included) raise nothing.
  static func alerts(calls: [Call], seen: Set<String>, book: [String: Caller], time: (Date) -> String) -> [CallAlert] {
    var missed: [String: [Call]] = [:]
    for call in calls where !call.outgoing && !call.answered && !seen.contains(call.id) {
      guard let number = digits(call.number), book[number] != nil else { continue }
      missed[number, default: []].append(call)
    }
    return missed.sorted { $0.key < $1.key }.compactMap { number, group in
      guard let caller = book[number], let last = group.map(\.date).max() else { return nil }
      let spokenSince = calls.contains { ($0.outgoing || $0.answered) && $0.date > last && digits($0.number) == number }
      if spokenSince { return nil }
      let count = group.count > 1 ? "\(group.count) missed calls, last" : "Missed call"
      return CallAlert(number: number, title: "Call back \(caller.who)", body: "\(caller.detail)\n\(count) at \(time(last)). Click to call.")
    }
  }
}
