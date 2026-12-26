// Reads the Mac's call history (ZCALLRECORD), which iCloud fills with the iPhone's calls.
// A call is written when it ends, so this can say "call back" but never "answer now".

import Foundation
import SQLite3

enum CallStore {
  static let database = home.appendingPathComponent("Library/Application Support/CallHistoryDB/CallHistory.storedata")

  static func load(since: Date, from url: URL = database) throws -> [Call] {
    var db: OpaquePointer?
    // Not immutable: the WAL holds the newest calls.
    guard sqlite3_open_v2("file:\(url.path)?mode=ro".replacingOccurrences(of: " ", with: "%20"), &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, nil) == SQLITE_OK else {
      let message = db.map { String(cString: sqlite3_errmsg($0)) } ?? "open failed"
      sqlite3_close(db)
      throw HelperError("Cannot open the call history (\(message)). Is Full Disk Access on for JobbyVoicemail?")
    }
    defer { sqlite3_close(db) }
    sqlite3_busy_timeout(db, 5000)

    let sql = """
      SELECT ZUNIQUE_ID, ZADDRESS, ZDATE, ZDURATION, ZANSWERED, ZORIGINATED
      FROM ZCALLRECORD WHERE ZDATE >= ? ORDER BY ZDATE
      """
    var stmt: OpaquePointer?
    guard sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK else {
      throw HelperError("The call history's layout changed: \(String(cString: sqlite3_errmsg(db)))")
    }
    defer { sqlite3_finalize(stmt) }
    sqlite3_bind_double(stmt, 1, since.timeIntervalSinceReferenceDate)

    var calls: [Call] = []
    var step = sqlite3_step(stmt)
    while step == SQLITE_ROW {
      let date = Date(timeIntervalSinceReferenceDate: sqlite3_column_double(stmt, 2))
      // ZADDRESS is a blob on some versions and text on others; SQLite hands either over as text.
      let number = sqlite3_column_text(stmt, 1).map { String(cString: $0) } ?? ""
      calls.append(
        Call(
          id: sqlite3_column_text(stmt, 0).map { String(cString: $0) } ?? "\(date.timeIntervalSinceReferenceDate)-\(number)",
          number: number,
          date: date,
          duration: sqlite3_column_double(stmt, 3),
          answered: sqlite3_column_int(stmt, 4) != 0,
          outgoing: sqlite3_column_int(stmt, 5) != 0
        ))
      step = sqlite3_step(stmt)
    }
    guard step == SQLITE_DONE else {
      throw HelperError("Reading the call history stopped early: \(String(cString: sqlite3_errmsg(db)))")
    }
    return calls
  }
}
