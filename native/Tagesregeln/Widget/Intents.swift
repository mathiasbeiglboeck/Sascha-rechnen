import AppIntents
import Foundation

// Knöpfe im Widget (interaktive Widgets, ab iPadOS 17). Jedes Tippen läuft hier im Widget-Prozess:
// eintragen, kurz abgleichen, danach zeichnet das System das Widget neu.

/// ✓ / ✗ bei einer Regel oder 1–5 bei der Sammlung. Derselbe Knopf noch einmal löscht den Eintrag.
struct MarkIntent: AppIntent {
    static let title: LocalizedStringResource = "Tagesregel eintragen"
    static let description = IntentDescription("Trägt ein, ob eine Tagesregel eingehalten wurde, oder die Sammlung 1–5.")

    @Parameter(title: "Regel") var rule: String
    @Parameter(title: "Wert") var value: Int
    @Parameter(title: "Tag") var day: String

    init() {}

    init(rule: String, value: Int, day: String) {
        self.rule = rule
        self.value = value
        self.day = day
    }

    func perform() async throws -> some IntentResult {
        Store.shared.toggle(rule, value, on: day)
        // Kurz auf den Server warten (dann sieht das andere iPad es bald); was nicht reicht, holt der nächste Abgleich nach
        await Sync.run(waitingAtMost: 2)
        return .result()
    }
}

/// Knopf „‹ Gestern“ / „Heute ›“: gestern nachtragen (springt nach 15 Minuten von selbst auf heute zurück)
struct SwitchDayIntent: AppIntent {
    static let title: LocalizedStringResource = "Heute oder gestern zeigen"

    init() {}

    func perform() async throws -> some IntentResult {
        Store.shared.switchDay()
        return .result()
    }
}

/// Das Symbol bei einem Fehler im Abgleich: gleich noch einmal versuchen
struct SyncNowIntent: AppIntent {
    static let title: LocalizedStringResource = "Tagesregeln abgleichen"

    init() {}

    func perform() async throws -> some IntentResult {
        await Sync.run(waitingAtMost: 8)
        return .result()
    }
}
