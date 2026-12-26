// JobbyVoicemail: the one process that holds Full Disk Access to read the
// Phone app's voicemail store. It is launched with `open`, so macOS checks
// this app's grant rather than the grant of whatever started it.
//
// Modes (first argument):
//   probe              list the stores' files and SQLite table layouts; no row contents.
//   export --days N    voicemails.json: the last N days of voicemails with transcripts.
//                      Apple's transcript when it made one, otherwise an on-device one.
//   audio ID...        audio.json: converts those voicemails to .m4a under audio/.
//   calls --days N     calls.json: the last N days of calls, without names.
//   watch              stays running; alerts on missed calls from numbers in callers.json.
//   contacts           adds the people in callers.json to the "Jobby" contacts group.
//
// Output goes to ~/Library/Application Support/JobbyVoicemail/, never stdout:
// `open` does not connect the app's stdout to the caller.

import Foundation

/// Bounds one run; the rest are transcribed on the next sweep.
let maxTranscriptionsPerRun = 40

func export(days: Int) async throws {
  let since = Date(timeIntervalSinceNow: -Double(days) * 86400)
  var transcribed = 0
  var problems: [[String: String]] = []
  var rows: [[String: Any]] = []
  for voicemail in try VoicemailStore.load(since: since) {
    var transcript = voicemail.appleTranscript
    var source: Any = transcript == nil ? NSNull() : "apple"
    if transcript == nil, let local = Audio.cachedTranscript(voicemail.id) {
      transcript = local
      source = "local"
    } else if transcript == nil, voicemail.audio != nil, transcribed < maxTranscriptionsPerRun, !Audio.failedRecently(voicemail.id) {
      transcribed += 1
      do {
        transcript = try await Audio.transcribe(voicemail)
        source = "local"
      } catch {
        Audio.recordFailure(voicemail.id, error)
        problems.append(["id": voicemail.id, "error": "\(error)"])
      }
    }
    if transcript?.isEmpty == true { transcript = nil }
    rows.append([
      "id": voicemail.id,
      "from": voicemail.from,
      "receivedAt": isoFormatter.string(from: voicemail.receivedAt),
      "durationSeconds": (voicemail.durationSeconds * 10).rounded() / 10,
      "kind": voicemail.kind,
      "read": voicemail.read,
      "transcript": transcript ?? NSNull(),
      "transcriptSource": source,
      "hasAudio": voicemail.audio != nil,
    ])
  }
  try write("voicemails.json", [
    "exportedAt": isoFormatter.string(from: Date()),
    "since": isoFormatter.string(from: since),
    "voicemails": rows,
    "transcribed": transcribed,
    "problems": problems,
  ])
}

func exportAudio(ids: [String]) async throws {
  let wanted = Set(ids)
  var files: [String: String] = [:]
  var problems: [[String: String]] = []
  for voicemail in try VoicemailStore.load(since: .distantPast) where wanted.contains(voicemail.id) {
    do {
      files[voicemail.id] = try await Audio.m4a(for: voicemail).path
    } catch {
      problems.append(["id": voicemail.id, "error": "\(error)"])
    }
  }
  for id in wanted.subtracting(files.keys) where !problems.contains(where: { $0["id"] == id }) {
    problems.append(["id": id, "error": "Not in the voicemail store (deleted?)."])
  }
  try write("audio.json", ["files": files, "problems": problems])
}

func option(_ name: String, in arguments: [String], default fallback: Int) -> Int {
  guard let at = arguments.firstIndex(of: name), at + 1 < arguments.count else { return fallback }
  return Int(arguments[at + 1]) ?? fallback
}

func exportCalls(days: Int) throws {
  let calls = try CallStore.load(since: Date(timeIntervalSinceNow: -Double(days) * 86400))
  try write("calls.json", [
    "exportedAt": isoFormatter.string(from: Date()),
    "calls": calls.map { call in
      [
        "id": call.id, "from": call.number, "at": isoFormatter.string(from: call.date),
        "answered": call.answered, "outgoing": call.outgoing, "durationSeconds": call.duration,
      ] as [String: Any]
    },
  ])
}

func run(_ arguments: [String]) async throws {
  switch arguments.first ?? "probe" {
  case "probe":
    try write("probe.json", [
      "ranAt": isoFormatter.string(from: Date()),
      "stores": storeRoots.map(probe),
    ])
  case "export":
    try await export(days: option("--days", in: arguments, default: 183))
  case "transcribe-file":
    try write("transcribe-file.json", ["text": try await Audio.transcribeFile(URL(fileURLWithPath: arguments[1]))])
  case "audio":
    try await exportAudio(ids: Array(arguments.dropFirst()))
  case "calls":
    try exportCalls(days: option("--days", in: arguments, default: 8))
  case "contacts":
    try await ContactSync.run()
  default:
    throw HelperError("Unknown mode \(arguments.first ?? "").")
  }
}

let arguments = Array(CommandLine.arguments.dropFirst())
let mode = arguments.first ?? "probe"
if mode == "watch" {
  // Before anything async: the app's run loop must own the main thread to receive clicks.
  MainActor.assumeIsolated { CallWatcher.runForever() }
}
// The newer modes run every few minutes, so each has its own error file: one failing must not
// look like the voicemail sweep's failure. run.sh reads the same name.
let errorFile = ["calls", "contacts"].contains(mode) ? "error-\(mode).json" : "error.json"
Task.detached {
  do {
    try await run(arguments)
    exit(0)
  } catch {
    try? write(errorFile, ["error": "\(error)"])
    exit(1)
  }
}
dispatchMain()
