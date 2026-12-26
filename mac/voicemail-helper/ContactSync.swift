// Adds the recruiters in callers.json to a "Jobby" contacts group. The iPhone, through iCloud
// Contacts, then names them while it rings, which the call history cannot do.
//
// It only ever changes cards it made itself, and only while they still say what it wrote.
// It never deletes a card, and a card the owner deleted is not made again.

import Contacts
import Foundation

enum ContactSync {
  static let groupName = "Jobby"

  /// What a card says. The ringing screen shows the name and the number's label, so the firm goes
  /// into the name and the role into the label as well as their own fields.
  struct Card: Codable, Equatable {
    let name: String
    let firm: String
    let role: String
    let number: String

    init(_ caller: Caller) {
      name = !caller.name.isEmpty && !caller.firm.isEmpty ? "\(caller.name) (\(caller.firm))" : caller.who
      firm = caller.firm
      role = caller.role
      number = "+1\(caller.number)"
    }

    init(_ contact: CNContact) {
      name = contact.givenName
      firm = contact.organizationName
      role = contact.jobTitle
      number = contact.phoneNumbers.first?.value.stringValue ?? ""
    }

    func fill(_ contact: CNMutableContact) {
      contact.givenName = name
      contact.organizationName = firm
      contact.jobTitle = role
      contact.phoneNumbers = [CNLabeledValue(label: role.isEmpty ? CNLabelWork : role, value: CNPhoneNumber(stringValue: number))]
    }
  }

  struct Made: Codable {
    let contactID: String
    let card: Card
  }

  struct State: Codable {
    var groupID: String?
    var made: [String: Made] = [:]
  }

  static func run() async throws {
    let store = CNContactStore()
    guard try await store.requestAccess(for: .contacts) else {
      throw HelperError("Contacts access is off for JobbyVoicemail (System Settings, Privacy & Security, Contacts).")
    }
    let startedAt = Date()
    let book = try JSONDecoder().decode(CallerBook.self, from: Data(contentsOf: outDir.appendingPathComponent("callers.json"))).callers
    let stateFile = outDir.appendingPathComponent("contacts-state.json")
    // Unreadable state stops here: starting over would make every card twice.
    var state = fm.fileExists(atPath: stateFile.path) ? try JSONDecoder().decode(State.self, from: Data(contentsOf: stateFile)) : State()
    func save() throws { try JSONEncoder().encode(state).write(to: stateFile, options: .atomic) }

    let group = try jobbyGroup(store, state.groupID)
    state.groupID = group.identifier
    try save()

    let keys = [CNContactGivenNameKey, CNContactOrganizationNameKey, CNContactJobTitleKey, CNContactPhoneNumbersKey] as [CNKeyDescriptor]
    var counts = ["added": 0, "updated": 0, "alreadyInContacts": 0, "leftAlone": 0]
    for (number, caller) in book.sorted(by: { $0.key < $1.key }) {
      // A bare number tells the owner nothing the ringing phone does not.
      guard !caller.name.isEmpty || !caller.firm.isEmpty else { continue }
      let card = Card(caller)
      if let made = state.made[number] {
        if made.card == card { continue }
        let predicate = CNContact.predicateForContacts(withIdentifiers: [made.contactID])
        guard let contact = try store.unifiedContacts(matching: predicate, keysToFetch: keys).first,
          Card(contact) == made.card, let editable = contact.mutableCopy() as? CNMutableContact
        else {
          counts["leftAlone", default: 0] += 1
          continue
        }
        card.fill(editable)
        let request = CNSaveRequest()
        request.update(editable)
        try store.execute(request)
        state.made[number] = Made(contactID: made.contactID, card: card)
        counts["updated", default: 0] += 1
      } else {
        let known = CNContact.predicateForContacts(matching: CNPhoneNumber(stringValue: card.number))
        if try !store.unifiedContacts(matching: known, keysToFetch: keys).isEmpty {
          counts["alreadyInContacts", default: 0] += 1
          continue
        }
        let contact = CNMutableContact()
        card.fill(contact)
        let request = CNSaveRequest()
        request.add(contact, toContainerWithIdentifier: nil)
        request.addMember(contact, to: group)
        try store.execute(request)
        state.made[number] = Made(contactID: contact.identifier, card: card)
        counts["added", default: 0] += 1
      }
      // After every card: a crash must not leave one that the next run makes again.
      try save()
    }
    let container = try store.containers(matching: CNContainer.predicateForContainers(withIdentifiers: [store.defaultContainerIdentifier()])).first
    // Contacts in a local container never reach the iPhone.
    let syncs = container?.type == .cardDAV || container?.type == .exchange
    try write("contacts.json", ["syncedAt": isoFormatter.string(from: startedAt), "counts": counts, "account": container?.name ?? "", "reachesPhone": syncs])
  }

  private static func jobbyGroup(_ store: CNContactStore, _ id: String?) throws -> CNGroup {
    let groups = try store.groups(matching: CNGroup.predicateForGroupsInContainer(withIdentifier: store.defaultContainerIdentifier()))
    if let known = groups.first(where: { $0.identifier == id }) ?? groups.first(where: { $0.name == groupName }) { return known }
    let group = CNMutableGroup()
    group.name = groupName
    let request = CNSaveRequest()
    request.add(group, toContainerWithIdentifier: nil)
    try store.execute(request)
    return group
  }
}
