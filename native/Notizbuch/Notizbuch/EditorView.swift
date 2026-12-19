import SwiftUI
import UIKit

enum ToolMode {
    case pen, eraser, lasso
    /// Zeigestift: leuchtet, verschwindet nach etwa zehn Sekunden, wird nicht gespeichert
    case pointer
}

/// Stift, Farbe, Dicke und ob die Menüs sichtbar sind
@MainActor
final class ToolState: ObservableObject {
    /// Schwarz, Grau, Blau, Rot, Grün, Orange (Palette: zugleich die einzigen Farbtöne der App)
    static let colors: [UIColor] = Palette.all
    static let colorNames = Palette.names
    /// Eingestellte Strichbreiten in Seitenpunkten (Seite = 768 Punkte breit, 1 Punkt ≈ 0,27 mm auf A4). Gezeichnet
    /// werden sie anders: PencilKits Stift (.pen) brachte bei Mathias' Druck nur etwa 0,69 + 0,22 × Breite aufs Papier
    /// (gemessen 19.11. an seiner Seite mit den Stufen von 120) und geht nur von etwa 0,88 bis 25,66 Punkte der
    /// Leinwand. Daraus zurückgerechnet, damit die Striche geometrisch gleichmäßig werden, je etwa 1,7-mal so dick wie
    /// der vorige: gezeichnet ≈ 0,45 · 0,83 · 1,39 · 2,32 · 3,88 (≈ 0,12 · 0,23 · 0,38 · 0,63 · 1,06 mm). Die dünnste
    /// ist der Feinstift mit fester Breite (.monoline, ohne Druck), die zweite der Stift an seiner Untergrenze. Seit
    /// 20.11. ist der Feinstift 0,25 (≈ 0,07 mm): Mit 0,45 unterschied er sich für Mathias kaum von der zweiten Stufe.
    /// Die dickste passt auch quer am 13-Zoll-iPad noch unter die Obergrenze (14,3 × 1376/768 = 25,6), so wird sie
    /// hochkant und quer gleich dick. Fester Druck macht die dicken Stufen deutlich dicker
    static let widths: [CGFloat] = [0.25, 0.65, 3.15, 7.3, 14.3]
    /// Die dünnste Stufe zeichnet der Feinstift (siehe CanvasController.makeInkingTool)
    static let fineIndex = 0
    /// Durchmesser der Punkte, die in der Leiste für die Dicken stehen: gleiche Schritte wie die Wurzel der Dicke
    static let widthDots: [CGFloat] = [3, 6.5, 10, 13.5, 17]
    /// Beim Radieren stehen die Dicken als Ringe für seine Größe: etwas größer, damit auch der kleinste ein Ring bleibt
    static let eraserDots: [CGFloat] = [6, 8.5, 11, 13.5, 17]
    /// Radius des Radierers je Dicke, in Bildschirmpunkten (Wunsch 9.12.: „dass sich die eingestellte Dicke auch auf
    /// den Radierer bezieht“). Die mittlere Stufe, mit der jedes Dokument beginnt, ist so groß wie der Radierer bis
    /// dahin (8); darunter kleiner zum genauen Radieren, darüber je doppelt so groß zum Wegwischen
    static let eraserRadii: [CGFloat] = [3, 5, 8, 16, 32]

    /// Blau: Startfarbe beim Öffnen eines Notizbuchs (Wunsch 1.12.)
    static let startColorIndex = 2
    @Published var colorIndex = ToolState.startColorIndex
    /// Beim Start Dicke 3 (≈ 0,38 mm), am nächsten an der bisherigen Startdicke (120: ≈ 0,32 mm)
    @Published var widthIndex = 2
    @Published var mode = ToolMode.pen
    /// Am iPhone startet jedes Dokument im Nur-Sehen-Modus
    @Published var viewOnly = UIDevice.current.userInterfaceIdiom == .phone
    /// Alle Menüs aus, auch die eigene Zeile oben. Bis 15.12. per Drücken am Pencil Pro; seit Drücken das Lasso schaltet,
    /// nur noch für Tests (notizbuch://debug/tool?menus=0)
    @Published var menusHidden = false
    /// Am iPad mit der eigenen Zeile: Antippen des Datums blendet die Leiste aus und wieder ein (Wunsch 25.11., für das
    /// iPad mini ohne Drücken am Pencil). Uhrzeit, Datum und Akku bleiben dabei stehen, die Tabs gehen mit der Leiste.
    /// Mit Pencil Pro blendet auch ein Tipp auf den Akku sie aus und ein, und von der Zeile bleiben nur Uhrzeit und Akku
    /// (hidesWholeMenu). Nicht in Walters App: Dort bleibt die Leiste immer stehen (Wunsch 9.12.)
    @Published var barHidden = false
    /// Am iPad wählbar: statt der Leiste oben das Minimalmenü am linken Rand (MiniMenu: Stift, Radierer, Lasso und
    /// zurück zur ganzen Leiste; Wunsch 13.12., für iPads ohne Drücken am Pencil Pro, etwa das iPad mini mit dem
    /// einfachen Pencil; davor eine eingeklappte Leiste oben mit nur dem Radierer). Bleibt auf dem Gerät gespeichert.
    /// Mit Pencil Pro gibt es das Minimalmenü nicht (hidesWholeMenu), auch wenn es hier gespeichert ist. Walters App hat
    /// kein Einklappen und startet immer ausgeklappt, auch wenn ein früherer Build sie eingeklappt gespeichert hat
    @Published var menuCollapsed = !Edition.isWalter && UserDefaults.standard.bool(forKey: "menuCollapsed") {
        didSet { UserDefaults.standard.set(menuCollapsed, forKey: "menuCollapsed") }
    }
    /// Gerät mit Apple Pencil Pro (PencilPro: aus der Liste der Modelle, oder hier wurde schon einmal gedrückt). Zum
    /// Testen im Simulator umstellbar: notizbuch://debug/tool?pencilpro=0|1
    @Published var pencilPro = PencilPro.known

    /// Mathias' App am iPad mit Pencil Pro (Wunsch 15.12.): Lasso und Radierer gibt es am Pencil (Drücken, Doppeltippen),
    /// darum blendet ein Tipp auf den Akku (oder WLAN) das Menü ganz aus und wieder ein, statt Stift ↔ Radierer; ein
    /// Minimalmenü gibt es dann nicht. Ausgeblendet stehen oben nur Uhrzeit und Akku: Akku antippen holt das Menü zurück,
    /// Uhrzeit antippen führt zur Übersicht. Zuerst (Build 350) klickte ein Pfeil rechts in der Leiste es weg; den wollte
    /// Mathias am selben Abend nicht mehr („durch ein Tippen auf die Batterie, sodass es keinen eigenen Ausblendknopf mehr
    /// braucht“). Nicht in Walters App (seine Leiste bleibt immer stehen) und nicht am iPhone (keine eigene Zeile, kein
    /// Pencil)
    var hidesWholeMenu: Bool {
        pencilPro && !Edition.isWalter && UIDevice.current.userInterfaceIdiom == .pad
    }

    /// Das Menü ist so weggeklickt: Von der eigenen Zeile stehen nur Uhrzeit und Akku
    var onlyClockAndBattery: Bool { hidesWholeMenu && barHidden && !menusHidden }
    /// Kurzer Hinweis, wenn bei ausgeblendeten Menüs das Werkzeug wechselt
    @Published var flash: String?
    /// Das Dokument auf der Leinwand ist aus LaTeX gesetzt, die Leiste zeigt die Kamera (Walters Wunsch 15.12.: Text von
    /// Fotos von Papierzetteln, PaperPhotos.swift; Mathias' Vortragsmodus)
    @Published var photoText = false
    /// Nach den Fotos: die Bitte, auf die Stelle zu tippen, an die ihr Text soll (mit „Cancel“); nil: keine
    @Published var photoPrompt: String?
    /// Neben der Bitte auch „At the End“: Die Fotos sind aus einem Vortrag (in Walters App nur aus dem Abschnitt „Board or
    /// Slides in a Talk“, Fotos von Zetteln brauchen eine Stelle)
    @Published var photoPromptAtEnd = false
    /// Vortragsmodus (Mathias' Wunsch 15.12., in Walters App seit 19.12. abends): Fotos von Tafel oder Folien gehen ohne
    /// Nachfrage nach der Stelle gleich ans Ende, in den Abschnitt „Talk notes“ („Talk Mode“ im Menü der Kamera). Bleibt
    /// auf dem Gerät gespeichert
    @Published var talkMode = UserDefaults.standard.bool(forKey: "talkMode") {
        didSet { UserDefaults.standard.set(talkMode, forKey: "talkMode") }
    }
    /// Vortragsmodus: Fotoaufträge im offenen Dokument, an denen Claude noch arbeitet (Zahl neben der Kamera)
    @Published var photoQueue = 0
    /// Zahl der Gäste, die gerade live zusehen (nil = nicht geteilt)
    @Published var guests: Int?
    /// Seitenübersicht (drei Spalten) ist offen
    @Published var overviewShown = false
    /// Suche im gedruckten Text eines PDFs (Wunsch 5.12.): Feld unter der Leiste offen, Eingabe, Stand („3 of 12“).
    /// Die Eingabe bleibt beim Schließen und für das nächste Dokument stehen
    @Published var findShown = false
    @Published var findText = ""
    @Published var findStatus = FindStatus()
    /// Zählt Cmd+F bei schon offenem Feld: Das Feld nimmt dann wieder die Eingabe
    @Published var findFocusRequest = 0

    weak var canvas: CanvasController?
    private var flashTask: Task<Void, Never>?

    /// Kurzer Hinweis oben; ein leerer Text blendet ihn aus
    func show(_ message: String, seconds: Double = 1.6) {
        flash = message.isEmpty ? nil : message
        flashTask?.cancel()
        flashTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(seconds))
            guard !Task.isCancelled else { return }
            self?.flash = nil
        }
    }

    /// Ein anderes Dokument kommt auf die Leinwand (Tab-Wechsel, Öffnen): Was zum vorigen gehörte, fällt weg.
    /// Werkzeug, Farbe und Dicke bleiben; am iPhone beginnt jedes Dokument wieder im Nur-Sehen-Modus
    func prepareForDocument() {
        overviewShown = false
        findShown = false
        findStatus = FindStatus()
        guests = nil
        photoText = false
        photoPrompt = nil
        photoPromptAtEnd = false
        photoQueue = 0
        if UIDevice.current.userInterfaceIdiom == .phone { viewOnly = true }
    }

    /// Lupe oder Cmd+F: Suchfeld auf (nur bei PDFs); ist es schon offen, nimmt es wieder die Eingabe
    func openFind() {
        guard let canvas, canvas.doc.kind == .pdf else { return }
        if findShown {
            findFocusRequest += 1
            return
        }
        findShown = true
        canvas.openFind(text: findText)
    }

    /// Kreuz oder Esc: Suchfeld zu, Treffer weg, gelesener Text frei
    func closeFind() {
        findShown = false
        findStatus = FindStatus()
        canvas?.closeFind()
    }

    /// Antippen der Lupe: auf und zu
    func toggleFind() {
        if findShown { closeFind() } else { openFind() }
    }

    /// Doppeltippen am Pencil oder (ohne Pencil Pro) Antippen von WLAN und Akku: Radierer ↔ Stift (vom Lasso aus zum
    /// Radierer). Ohne sichtbare Leiste sagt ein Hinweis, was jetzt gilt
    func toggleEraser() {
        mode = mode == .eraser ? .pen : .eraser
        guard menusHidden || barHidden else { return }
        show(mode == .eraser ? "Eraser" : "Pen", seconds: 0.9)
    }

    /// Antippen einer Dicke: Sie gilt für Stift und Radierer (Wunsch 9.12.). Beim Radieren bleibt der Radierer an und
    /// wird so groß wie die Dicke; sonst geht es wie bisher zum Stift
    func selectWidth(_ i: Int) {
        widthIndex = i
        if mode != .eraser { mode = .pen }
    }

    /// Alles, was Claude als Tinte ins Dokument geschrieben hat, auf einmal entfernen (lang auf den Radierer drücken,
    /// Wunsch 9.12.); seine eigene Schrift bleibt. Rückgängig holt es zurück
    func removeClaudeNotes() {
        guard let canvas, !viewOnly else { return }
        let n = canvas.removeClaudeInk()
        show(n > 0 ? "Removed Claude's notes" : "No notes from Claude in this document")
    }

    /// Alle Markierungen von Fragen an Claude (die Sprechblasen) im Dokument auf einmal löschen, samt Antworten (lang
    /// auf den Radierer drücken, Wunsch 18.12.: „einen Knopf … im Menü, der alle Marker, die nach Fragen an Claude im
    /// Dokument entstanden sind, löscht“). Claudes Tinte bleibt, Fragen in Arbeit auch. Rückgängig holt sie zurück
    func removeClaudeMarks() {
        guard let canvas, !viewOnly else { return }
        let (n, waiting) = canvas.removeClaudeMarks()
        let running = waiting > 0 ? " · \(waiting) still running" : ""
        if n > 0 {
            show("Removed \(n == 1 ? "1 mark" : "\(n) marks")" + running, seconds: 2.2)
        } else {
            show(waiting > 0 ? "No finished marks yet" + running : "No marks from Claude in this document")
        }
    }

    /// Pencil Pro zweimal hin und her gedreht: Lasso ↔ Stift (Wunsch 25.11.). Ohne sichtbare Leiste sagt ein Hinweis,
    /// was jetzt gilt (das Minimalmenü zeigt Lasso und Stift selbst)
    func toggleLasso() {
        mode = mode == .lasso ? .pen : .lasso
        guard menusHidden || barHidden else { return }
        show(mode == .lasso ? "Lasso" : "Pen", seconds: 0.9)
    }

    /// Drücken am Pencil Pro: Lasso ↔ Stift wie zweimal Drehen, in beiden Ausgaben. Wunsch 15.12. für Walters App (iPad
    /// Air mit Pencil Pro: „mit Stift zusammendrücken auf Lasso umschalten“) und am selben Tag für Mathias' App („fest
    /// drücken, dass Lasso ein und aus schaltet“); Doppeltippen bleibt der Radierer. Bis dahin blendete Drücken in
    /// Mathias' App alle Menüs aus, das macht jetzt ein Tipp auf den Akku (hidesWholeMenu). Mit ausgeblendeter
    /// Leiste sagt ein kurzer Hinweis, was jetzt gilt. Nur ein Pencil Pro kann drücken: Das Gerät gilt danach als eines
    /// mit Pencil Pro, auch wenn sein Modell noch nicht in der Liste steht
    func squeeze() {
        if !pencilPro {
            pencilPro = true
            PencilPro.noteSqueeze()
        }
        toggleLasso()
    }
}

/// Der Editor mit den offenen Dokumenten als Tabs; sichtbar ist immer eines davon
struct EditorView: View {
    @ObservedObject var tabs: TabsModel
    @ObservedObject var tools: ToolState
    @EnvironmentObject private var store: DocumentStore
    @EnvironmentObject private var sync: SyncEngine

    /// Höhe der Tab-Zeile samt Abstand zur Leiste
    static let tabRowHeight: CGFloat = 32

    /// Am iPad zeichnet die App die Zeile über der Leiste selbst (Uhrzeit, Tabs, Akku) statt der Statusleiste des
    /// Systems: So stehen die Tabs oben zwischen Uhrzeit und Akku, und eine Zeile wird frei. Ab iPadOS 26 sitzen die
    /// Fensterknöpfe links, und die Zeile weicht ihnen aus. Davor liegt oben in der Mitte der Knopf fürs Multitasking
    /// („•••“): Dort lässt die Zeile die Mitte frei, und die Tabs stehen links neben der Uhrzeit (StatusLine). Seit dem
    /// Wunsch vom 11.12. auch so (altes iPad Pro mit iPadOS 18: die Leiste lag dort unter Statusleiste und Tabs tiefer)
    private var ownStatusLine: Bool {
        UIDevice.current.userInterfaceIdiom == .pad
    }
    /// Minimalmenü links statt der Leiste; nicht mit Pencil Pro (dort blendet der Akku das Menü ganz aus)
    private var collapsed: Bool {
        UIDevice.current.userInterfaceIdiom == .pad && tools.menuCollapsed && !tools.hidesWholeMenu
    }
    /// Tabs stehen über der Leiste, wenn sie eingeblendet und ausgeklappt ist; auch ein einzelner, damit sich jeder
    /// Tab mit seinem Kreuz schließen lässt (der letzte führt zurück zur Übersicht)
    private var tabsShown: Bool { !tools.menusHidden && !tools.barHidden && !collapsed && !tabs.ids.isEmpty }
    /// Was über der Leiste steht: am iPad die eigene Zeile, am iPhone die Tabs
    private var aboveBar: CGFloat { ownStatusLine ? StatusLine.height : (tabsShown ? Self.tabRowHeight : 0) }
    /// Hinweise stehen unter der Leiste; ohne sie (auch mit dem Minimalmenü) gleich unter der eigenen Zeile, ohne Menüs
    /// ganz oben
    private var flashTop: CGFloat {
        if tools.menusHidden { return 10 }
        let find: CGFloat = tools.findShown && !tools.onlyClockAndBattery ? FindBar.height + 6 : 0
        return (tools.barHidden || collapsed ? aboveBar + 10 : 64 + aboveBar) + find
    }

    // Antippen in der eigenen Zeile am iPad (Wunsch 25.11.)

    /// Uhrzeit: zur Übersicht der Notizbücher, wie „zurück“ in der Leiste (die Tabs bleiben offen). Nicht, solange in
    /// der Seitenübersicht Seiten gelöscht, eingefügt oder zurückgeholt werden: Die Übersicht ist dann gesperrt, und
    /// die laufende Änderung schriebe sonst noch in die schon geschlossene Leinwand (Striche könnten verloren gehen).
    /// Aus der Übersicht geht diese zuerst zu: Sie blendet weich aus, statt beim Wegfahren schlagartig zu verschwinden
    private func tapClock() {
        guard tools.canvas?.isRestructuring != true else { return }
        if tools.overviewShown { tools.overviewShown = false }
        tabs.closeEditor()
    }
    /// Datum: Leiste aus und wieder ein (nicht in Walters App: Dort bleibt sie stehen, und das Datum ist kein Knopf). Mit
    /// Pencil Pro wie der Akku: Danach stehen nur noch Uhrzeit und Akku, das Datum nicht mehr
    private func tapDate() {
        guard !Edition.isWalter else { return }
        tools.barHidden.toggle()
    }
    /// WLAN und Akku: Stift ↔ Radierer, wie Doppeltippen am Pencil. Mit Pencil Pro blenden sie das Menü aus und wieder
    /// ein (Wunsch 15.12.): Ausgeblendet stehen nur Uhrzeit und Akku
    private func tapDevice() {
        if tools.hidesWholeMenu {
            tools.barHidden.toggle()
        } else {
            tools.toggleEraser()
        }
    }

    var body: some View {
        // Leiste als Overlay: Wird sie breiter, darf das nie die Größe der Leinwand ändern
        Color.clear
            .overlay(alignment: .top) {
                ZStack(alignment: .top) {
                    if !tools.menusHidden {
                        VStack(spacing: 6) {
                            if ownStatusLine {
                                StatusLine(tabs: tabs, showTabs: tabsShown, menuToggle: tools.hidesWholeMenu,
                                           minimal: tools.onlyClockAndBattery, onClock: { tapClock() },
                                           onDate: Edition.isWalter ? nil : { tapDate() }, onDevice: { tapDevice() },
                                           countdown: ClaudeCountdown.enabled ? sync.countdown : nil,
                                           onCountdown: { tools.show($0, seconds: 3) })
                            } else if tabsShown {
                                TabStrip(tabs: tabs)
                                    .transition(.opacity)
                            }
                            // Mit dem Minimalmenü steht oben keine Leiste, nur die eigene Zeile
                            if !tools.barHidden && !collapsed {
                                ToolBar(tools: tools, onClose: { tabs.closeEditor() },
                                        canSearch: tabs.activeDocument?.kind == .pdf)
                                    .padding(.horizontal, 12)
                                    .transition(.opacity)
                            }
                            // Mit weggeklicktem Menü auch das Suchfeld (es bleibt offen und kommt mit dem Menü zurück)
                            if tools.findShown && !tools.onlyClockAndBattery {
                                FindBar(tools: tools)
                                    .padding(.horizontal, 12)
                                    .transition(.opacity)
                            }
                        }
                        .padding(.top, ownStatusLine ? 0 : 6)
                        .transition(.move(edge: .top).combined(with: .opacity))
                    }

                    if let flash = tools.flash {
                        // Lange Hinweise (etwa mit einem Dokumentnamen) brechen am iPhone um: dann mittig, und die
                        // Ecken runden sich wie eine Kapsel, ohne den Text anzuschneiden
                        Text(flash)
                            .font(.callout.weight(.medium))
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, 14).padding(.vertical, 7)
                            .background(.ultraThinMaterial, in: RoundedRectangle(cornerRadius: 17, style: .continuous))
                            .padding(.horizontal, 16)
                            .padding(.top, flashTop)
                            .transition(.opacity)
                    }
                    // Text von Fotos: Bitte, auf die Stelle zu tippen (unter einem Hinweis, wenn einer steht)
                    if let prompt = tools.photoPrompt {
                        PhotoPrompt(text: prompt, onCancel: { tools.canvas?.cancelPhotoPlacement() }, onEnd: photoEnd)
                            .padding(.horizontal, 16)
                            .padding(.top, flashTop + (tools.flash == nil ? 0 : 44))
                            .transition(.opacity)
                    }
                }
            }
            // Minimalmenü am linken Rand: wie die Leiste aus mit dem Datum und dem Drücken am Pencil Pro
            .overlay {
                if collapsed && !tools.menusHidden && !tools.barHidden {
                    GeometryReader { geo in
                        MiniMenu(tools: tools)
                            .position(x: MiniMenu.width / 2, y: geo.size.height * (1 - MiniMenu.heightFraction))
                    }
                    .ignoresSafeArea()
                    .transition(.move(edge: .leading).combined(with: .opacity))
                }
            }
            .background {
                // Je Tab und Wechsel eine eigene Leinwand: Die vorige ist da schon geschlossen (TabsModel). Platz für
                // die Tab-Zeile (am iPad die eigene Zeile) hat sie immer, auch mit dem Minimalmenü: Die Zeile
                // kommt und geht ohne neue Leinwand (ganze Leiste, Menüs ein), ihr Rand oben gilt aber ab dem Öffnen
                if let doc = tabs.activeDocument {
                    CanvasRepresentable(doc: doc, store: store, sync: sync, tools: tools,
                                        start: tabs.viewport(for: doc.id),
                                        topExtra: ownStatusLine ? StatusLine.height : Self.tabRowHeight,
                                        ownStatusLine: ownStatusLine)
                        .id("\(doc.id.uuidString)-\(tabs.generation)")
                        .ignoresSafeArea()
                }
            }
        // Die Übersicht liegt über der Leinwand statt in einem eigenen Vollbild: So bleibt die Leinwand offen,
        // gleicht weiter ab und bekommt fremde Striche direkt (ein Vollbild würde sie wie beim Schließen abmelden)
        .overlay {
            if tools.overviewShown, let canvas = tools.canvas {
                // Auch über der Übersicht die eigene Zeile statt der Statusleiste: Kommt diese beim Öffnen wieder,
                // ändert sich der sichere Bereich, und Leiste und Leinwand darunter springen. Die Zeile steht über der
                // Übersicht, nicht als safeAreaInset: Dessen Rand übergeht die Titelzeile der NavigationStack, sie lag
                // dann unter Uhrzeit und WLAN (Runde 7)
                VStack(spacing: 0) {
                    // Die Uhrzeit führt auch von hier zu den Notizbüchern; Datum und Akku tun hier nichts (keine Leiste,
                    // kein Stift)
                    if ownStatusLine {
                        StatusLine(tabs: tabs, showTabs: false, onClock: { tapClock() },
                                   countdown: ClaudeCountdown.enabled ? sync.countdown : nil)
                    }
                    PageOverview(controller: canvas) { tools.overviewShown = false }
                }
                .background(Color(white: 0.92).ignoresSafeArea())
                .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.15), value: tools.overviewShown)
        // Am iPad ersetzt die eigene Zeile die Statusleiste, auch über der Seitenübersicht
        .statusBarHidden(tools.menusHidden || ownStatusLine)
        // Ohne Menüs, auch mit weggeklicktem Menü (nur Uhrzeit und Akku), verschwindet nach kurzem der Balken unten
        .persistentSystemOverlays(tools.menusHidden || tools.onlyClockAndBattery ? .hidden : .automatic)
        .animation(.easeOut(duration: 0.2), value: tools.menusHidden)
        .animation(.easeOut(duration: 0.2), value: tools.barHidden)
        .animation(.easeOut(duration: 0.2), value: tools.menuCollapsed)
        .animation(.easeOut(duration: 0.2), value: tools.flash)
        .animation(.easeOut(duration: 0.2), value: tools.photoPrompt)
        .animation(.easeOut(duration: 0.2), value: tabsShown)
        .animation(.easeOut(duration: 0.15), value: tools.findShown)
        #if DEBUG
        // Nur für Tests im Simulator: notizbuch://debug/… (CanvasController.debugCommand)
        .onOpenURL { url in
            guard url.scheme == "notizbuch", url.host == "debug" else { return }
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
            // debug/tool?mode=pen|eraser|lasso|pointer&edit: Werkzeug wie in der Leiste wählen (edit: wie „Bearbeiten“);
            // &width=0…4, &overview=1|0 (Seitenübersicht), &overviewtap=N, &collapsed=1|0 (Minimalmenü links), &menus=0|1 (Menüs aus/an),
            // &bar=0|1 (Leiste aus/an wie mit dem Datum), &pencilpro=1|0 (Gerät mit oder ohne Pencil Pro, nur bis zum
            // nächsten Start; ein Drücken stellt wieder auf 1)
            if url.path == "/tool" {
                switch value("mode") {
                case "pen"?: tools.mode = .pen
                case "eraser"?: tools.mode = .eraser
                case "lasso"?: tools.mode = .lasso
                case "pointer"?: tools.mode = .pointer
                default: break
                }
                if items.contains(where: { $0.name == "edit" }) { tools.viewOnly = false }
                if let i = value("width").flatMap({ Int($0) }), ToolState.widths.indices.contains(i) { tools.widthIndex = i }
                if let v = value("overview") { tools.overviewShown = v == "1" }
                // &overviewtap=N: wie Antippen des N-ten Bildes (ab 0) in der offenen Übersicht
                if let n = value("overviewtap").flatMap({ Int($0) }) {
                    NotificationCenter.default.post(name: PageOverview.debugTap, object: n)
                }
                if let v = value("collapsed") { tools.menuCollapsed = v == "1" }
                if let v = value("menus") { tools.menusHidden = v == "0" }
                if let v = value("bar") { tools.barHidden = v == "0" }
                if let v = value("pencilpro") { tools.pencilPro = v == "1" }
                return
            }
            // debug/status?tap=clock|date|device: wie Antippen von Uhrzeit, Datum oder WLAN/Akku in der eigenen Zeile;
            // tap=squeeze wie Drücken am Pencil Pro. Eine halbe Sekunde danach steht im Protokoll („Status-Debug: …“),
            // was dann gilt (ein Hinweis steht 0,9 s)
            if url.path == "/status" {
                let tap = value("tap") ?? "-"
                let tools = self.tools, tabs = self.tabs
                switch tap {
                case "clock": tapClock()
                case "date": tapDate()
                case "device": tapDevice()
                case "squeeze": tools.squeeze()
                default: break
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    NSLog("Status-Debug: %@ → Editor %@, Leiste %@ (eingeklappt %@), Menüs %@, Übersicht %@, Werkzeug %@, Hinweis %@, Pencil Pro %@ (%@), nur Uhr und Akku %@",
                          tap, tabs.editorShown ? "offen" : "zu", tools.barHidden ? "aus" : "an",
                          tools.menuCollapsed ? "ja" : "nein", tools.menusHidden ? "aus" : "an",
                          tools.overviewShown ? "offen" : "zu", "\(tools.mode)", tools.flash ?? "-",
                          tools.pencilPro ? "ja" : "nein", PencilPro.model, tools.onlyClockAndBattery ? "ja" : "nein")
                }
                return
            }
            // debug/find?q=…: Suche öffnen und eingeben (wie Lupe und Tippen); &step=next|prev, &submit (Enter), &close,
            // &hits=N (alle Treffer der Seite N ab 0 ins Protokoll). 0,8 s danach steht der Stand im Protokoll
            // („Find-Debug: …“), mit dem aktuellen Treffer im Fenster (Punkte)
            if url.path == "/find" {
                let tools = self.tools
                if items.contains(where: { $0.name == "close" }) {
                    tools.closeFind()
                } else {
                    if !tools.findShown { tools.openFind() }
                    // Kein PDF: bleibt zu, und die Eingabe bleibt die alte (wie beim Tippen, das hier nicht geht)
                    if tools.findShown, let q = value("q") {
                        tools.findText = q
                        tools.canvas?.findTextChanged(q, immediately: true)
                    }
                    switch value("step") {
                    case "next"?: tools.canvas?.stepFind(1)
                    case "prev"?: tools.canvas?.stepFind(-1)
                    default: break
                    }
                    if items.contains(where: { $0.name == "submit" }) { tools.canvas?.submitFind() }
                }
                let page = value("hits").flatMap { Int($0) }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                    NSLog("Find-Debug: %@", tools.canvas?.debugFindState(hitsOf: page) ?? "keine Leinwand")
                }
                return
            }
            // debug/countdown[?refresh][&tap]: Countdown für die offenen Fragen an Claude neu holen bzw. antippen; eine
            // Sekunde danach steht der Stand im Protokoll („Countdown-Debug: …“, mit dem Hinweis)
            if url.path == "/countdown" {
                let countdown = sync.countdown, tools = self.tools
                if items.contains(where: { $0.name == "refresh" }) { countdown.refresh(force: true) }
                if items.contains(where: { $0.name == "tap" }) { tools.show(countdown.summary(at: Date()), seconds: 3) }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
                    NSLog("Countdown-Debug: %@, Hinweis %@", countdown.debugDescription, tools.flash ?? "-")
                }
                return
            }
            // debug/awake?lowpower=1|0|auto&seconds=N: Stromsparmodus vortäuschen, Frist verkürzen; meldet den Stand
            if url.path == "/awake" {
                KeepAwake.shared.debug(lowPower: value("lowpower"), seconds: value("seconds").flatMap { Double($0) })
                return
            }
            tools.canvas?.debugCommand(url)
        }
        #endif
    }

    /// Vortragsmodus: „At the End“ neben der Bitte, auf die Stelle zu tippen (nur bei Fotos aus einem Vortrag)
    private var photoEnd: (() -> Void)? {
        guard tools.photoPromptAtEnd else { return nil }
        let tools = self.tools
        return { tools.canvas?.placePendingPhotosAtEnd() }
    }
}

struct CanvasRepresentable: UIViewControllerRepresentable {
    let doc: NoteDocument
    let store: DocumentStore
    let sync: SyncEngine
    @ObservedObject var tools: ToolState
    /// Wo die Leinwand öffnet (zurück in einem Tab); nil = oben
    var start: Viewport? = nil
    /// Platz für die Tabs über der Leiste (am iPad für die eigene Zeile)
    var topExtra: CGFloat = 0
    /// Am iPad steht die eigene Zeile an Stelle der Statusleiste des Systems
    var ownStatusLine = false

    func makeUIViewController(context: Context) -> CanvasController {
        let controller = CanvasController(doc: doc, store: store, sync: sync, start: start, topExtra: topExtra,
                                          ownStatusLine: ownStatusLine)
        controller.onFlash = { [weak tools] in tools?.show($0) }
        controller.onFlashTimed = { [weak tools] in tools?.show($0, seconds: $1) }
        // Gästezahl nur für das Dokument, das gerade zu sehen ist: Eine späte Antwort einer schon verlassenen Leinwand
        // (Teilen wartet noch auf den Server) gilt so wieder, wenn ihr Dokument vorne ist, aber nie für einen anderen Tab
        let id = doc.id
        controller.onGuests = { [weak tools] guests in
            if tools?.canvas?.doc.id == id { tools?.guests = guests }
        }
        // Stand der Suche nur für das Dokument, das gerade zu sehen ist (wie die Gästezahl)
        controller.onFindStatus = { [weak tools] status in
            guard let tools, tools.canvas?.doc.id == id, tools.findStatus != status else { return }
            tools.findStatus = status
        }
        // Text von Fotos (Walters App): Kamera und Bitte nur für das Dokument, das gerade zu sehen ist
        controller.onLaTeX = { [weak tools] latex in
            guard let tools, tools.canvas?.doc.id == id, tools.photoText != latex else { return }
            tools.photoText = latex
        }
        controller.onPhotoPrompt = { [weak tools] prompt, atEnd in
            guard let tools, tools.canvas?.doc.id == id || prompt == nil,
                  tools.photoPrompt != prompt || tools.photoPromptAtEnd != atEnd else { return }
            tools.photoPrompt = prompt
            tools.photoPromptAtEnd = atEnd && prompt != nil
        }
        controller.onPhotoQueue = { [weak tools] queue in
            guard let tools, tools.canvas?.doc.id == id, tools.photoQueue != queue else { return }
            tools.photoQueue = queue
        }
        controller.onSqueeze = { [weak tools] in tools?.squeeze() }
        controller.onToggleEraser = { [weak tools] in tools?.toggleEraser() }
        controller.onToggleLasso = { [weak tools] in tools?.toggleLasso() }
        tools.canvas = controller
        return controller
    }

    func updateUIViewController(_ controller: CanvasController, context: Context) {
        controller.apply(color: ToolState.colors[tools.colorIndex],
                         width: ToolState.widths[tools.widthIndex],
                         fine: tools.widthIndex == ToolState.fineIndex,
                         eraserRadius: ToolState.eraserRadii[tools.widthIndex],
                         mode: tools.mode,
                         viewOnly: tools.viewOnly)
    }

    /// Die Leinwand verschwindet (Tab-Wechsel, Editor zu): spätestens jetzt speichern und abmelden. Meist ist das
    /// schon geschehen (TabsModel schließt sie vor dem Wechsel), dann ändert es nichts
    static func dismantleUIViewController(_ controller: CanvasController, coordinator: ()) {
        controller.leave()
    }
}

/// Eine schmale Leiste: zurück, Farben, Dicken, Radierer, Rückgängig
struct ToolBar: View {
    @ObservedObject var tools: ToolState
    let onClose: () -> Void
    /// Lupe für die Suche im gedruckten Text (nur bei PDFs)
    var canSearch = false
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        if sizeClass == .compact {
            // Am iPhone (und in schmalen Fenstern am iPad) über die ganze Breite: Jedes Feld wird so breit, wie Platz
            // ist, und so hoch wie die Leiste, das Tippen geht leichter
            bar(spacing: 0, compact: true, wide: true)
        } else {
            // Schmale iPads (iPad mini: 744 bis 768 Punkte im Hochformat) und geteilter Bildschirm: erst enger, dann
            // wie am iPhone, statt über den Rand hinaus
            ViewThatFits(in: .horizontal) {
                bar(spacing: 14, compact: false)
                bar(spacing: 8, compact: false)
                // Mit der Lupe (PDFs) wird die Leiste etwas breiter: am iPad mini hochkant erst noch enger, bevor
                // Farben und Dicken in Menüs wandern
                bar(spacing: 6, compact: false)
                bar(spacing: 7, compact: true)
            }
        }
    }

    private func bar(spacing: CGFloat, compact: Bool, wide: Bool = false) -> some View {
        // Innenrand der Leiste links und rechts, oben und unten: Die Fläche des Pfeils reicht bis an ihren Rand
        let edge: CGFloat = wide ? 6 : (compact ? 12 : 16), rim: CGFloat = wide ? 2 : 8
        return HStack(spacing: spacing) {
            backButton(spacing: spacing, edge: edge, rim: rim, wide: wide)
            Button { tools.overviewShown = true } label: { Image(systemName: "square.grid.3x3").cell(wide) }
            if canSearch { searchButton(wide) }
            divider
            if tools.viewOnly {
                shareMenu(wide)
                divider
                Button { tools.viewOnly = false } label: {
                    // Nie gekürzt und nie über die Nachbarn: Das Feld ist genau so breit wie die Beschriftung, die
                    // anderen teilen sich den Rest
                    Label("Edit", systemImage: "pencil.tip").labelStyle(.titleAndIcon)
                        .padding(.horizontal, wide ? 10 : 0)
                        .frame(minHeight: wide ? 44 : nil)
                        .contentShape(Rectangle())
                        .fixedSize()
                }
            } else {
            if compact {
                compactPickers(wide)
            } else {
                colorButtons
                divider
                widthButtons
            }
            divider
            if compact {
                // Am iPhone ist zu wenig Platz: Werkzeuge in einem Menü
                modeMenu(wide)
            } else {
                // Zeigestift nur in Mathias' App (Vorführen beim Live-Teilen)
                if !Edition.isWalter {
                    modeButton(.pointer, symbol: "scribble", tint: Color(uiColor: PointerOverlay.ownColor))
                }
                eraserButton
                modeButton(.lasso, symbol: "lasso")
            }
            Button { tools.canvas?.undo() } label: { Image(systemName: "arrow.uturn.backward").cell(wide) }
            Button { tools.canvas?.redo() } label: { Image(systemName: "arrow.uturn.forward").cell(wide) }
            divider
            shareMenu(wide)
            // Kamera in LaTeX-Dokumenten (Wunsch 15.12.): in Walters App Text von Fotos von Papierzetteln, in Mathias'
            // App der Vortragsmodus
            if tools.photoText {
                divider
                photoButton(wide)
            }
            if UIDevice.current.userInterfaceIdiom == .phone {
                divider
                Button { tools.viewOnly = true } label: { Image(systemName: "eye").cell(wide) }
            }
            // Zum Minimalmenü am linken Rand, nur in Mathias' App am iPad ohne Pencil Pro: In Walters App bleibt die
            // Leiste immer ganz (Wunsch 9.12.), mit Pencil Pro blendet ein Tipp auf den Akku das Menü ganz aus (Wunsch
            // 15.12., ohne eigenen Knopf)
            if isPad && !Edition.isWalter && !tools.hidesWholeMenu {
                divider
                Button { tools.menuCollapsed = true } label: {
                    Image(systemName: "arrow.down.right.and.arrow.up.left").cell(wide)
                }
                .accessibilityLabel("Minimal Menu")
            }
            }
        }
        // Nur so hoch wie das höchste Feld: Der Pfeil füllt diese Höhe, ohne die Leiste zu strecken
        .fixedSize(horizontal: false, vertical: !wide)
        .font(.body)
        .tint(.primary)
        .padding(.horizontal, edge)
        .padding(.vertical, rim)
        // Quer am iPhone nicht über die ganze, sehr breite Zeile
        .frame(maxWidth: wide ? 600 : nil)
        .barBackground()
    }

    /// Zurück zu den Notizbüchern. In der schmalen Leiste (iPad, iPhone quer) nahm nur das Symbol (etwa 11 × 20 Punkte)
    /// das Tippen an, 7 bis 14 Punkte neben der Seitenübersicht (Wunsch 27.11.: am iPad oft nicht erkannt). Jetzt steht
    /// es 6 Punkte weiter weg, und die Fläche reicht über die ganze Höhe der Leiste, links bis an ihren Rand und rechts
    /// bis 3 Punkte vor die Mitte des Abstands; das Symbol bleibt in der Leiste, wo es ist (wie bei der Uhrzeit in der
    /// eigenen Zeile). Die 3 Punkte: SwiftUI nimmt einen Klick (Finger) offenbar auch etwas neben der Fläche an; im
    /// Simulator schloss in 180, wo sie bis zur Mitte reichte, ein Klick gerechnet 3 bis 5 Punkte rechts daneben noch
    /// den Editor, ebenso einer gut 3 Punkte außerhalb der runden Ecke (28.11.). In der breiten Leiste (iPhone
    /// hochkant, schmale Fenster) ist jedes Feld ohnehin 44 Punkte hoch und so breit, wie Platz ist
    @ViewBuilder private func backButton(spacing: CGFloat, edge: CGFloat, rim: CGFloat, wide: Bool) -> some View {
        let arrow = Image(systemName: "chevron.left").font(.body.weight(.semibold))
        if wide {
            Button(action: onClose) { arrow.cell(wide) }
        } else {
            let extra: CGFloat = 6, reach = (spacing + extra) / 2 - 3
            Button(action: onClose) {
                arrow
                    .frame(maxHeight: .infinity)
                    .padding(EdgeInsets(top: rim, leading: edge, bottom: rim, trailing: reach))
                    .contentShape(LeadingCapsule())
            }
            .padding(EdgeInsets(top: -rim, leading: -edge, bottom: -rim, trailing: extra - reach))
        }
    }

    private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    /// Lupe: Suchfeld auf und zu. Cmd+F öffnet es immer (und gibt ihm die Eingabe), daher ein eigener unsichtbarer Knopf
    private func searchButton(_ wide: Bool) -> some View {
        Button { tools.toggleFind() } label: {
            Image(systemName: "magnifyingglass")
                .padding(5)
                .background(tools.findShown ? Color.primary.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 7))
                .cell(wide)
        }
        .accessibilityLabel("Search")
        .background {
            Button("Search") { tools.openFind() }
                .keyboardShortcut("f", modifiers: .command)
                .opacity(0)
                .frame(width: 0, height: 0)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    /// Kamera: in Walters App für Papierzettel und (seit 19.12. abends) den Vortragsmodus, in Mathias' App für den
    /// Vortragsmodus (talkPhotoButton). Daneben die Zahl der Fotoaufträge, an denen Claude noch arbeitet
    private func photoButton(_ wide: Bool) -> some View {
        HStack(spacing: 4) {
            if Edition.isWalter {
                paperPhotoButton(wide)
            } else {
                talkPhotoButton(wide)
            }
            // Außerhalb des Menüs: dessen Beschriftung zeigt nur Symbole (wie die Zahl der Gäste beim Teilen)
            if tools.photoQueue > 0 {
                Text("\(tools.photoQueue)").font(.caption.weight(.semibold)).monospacedDigit()
                    .accessibilityLabel("\(tools.photoQueue) photo jobs in progress")
            }
        }
    }

    /// Walters App: Antippen öffnet den Scanner für Papierzettel, lange drücken bietet auch Fotos aus der Mediathek an.
    /// Danach tippt er auf die Stelle, an die der Text soll (CanvasController.startPhotoText). Seit 19.12. abends
    /// (Mathias: „I would not leave out … the talk mode for him“) darunter ein zweiter Abschnitt wie Mathias' Kamera
    /// (talkPhotoItems): Fotos von Tafel oder Folien in einem Vortrag. Mit Talk Mode ist das Symbol gefüllt, und Antippen
    /// nimmt ein Foto ohne Blitz, das ans Ende geht (wie bei Mathias)
    private func paperPhotoButton(_ wide: Bool) -> some View {
        Menu {
            Section("Paper Notes") {
                Button { tools.canvas?.startPhotoText(talk: false) } label: {
                    Label("Scan Paper Notes", systemImage: "doc.viewfinder")
                }
                Button { tools.canvas?.startPhotoText(library: true, talk: false) } label: {
                    Label("Choose Photos", systemImage: "photo.on.rectangle")
                }
            }
            Section("Board or Slides in a Talk") {
                talkPhotoItems
            }
        } label: {
            Image(systemName: tools.talkMode ? "camera.fill" : "camera").cell(wide)
        } primaryAction: {
            if tools.talkMode {
                tools.canvas?.startPhotoText(camera: true, atEnd: true, talk: true)
            } else {
                tools.canvas?.startPhotoText(talk: false)
            }
        }
        .accessibilityLabel("Photos")
    }

    /// Die Einträge des Vortragsmodus (Mathias' Kamera; in Walters App der zweite Abschnitt): Kamera ohne Blitz, Scanner,
    /// Mediathek, und der Schalter Talk Mode (die Fotos gehen ohne Nachfrage ans Ende)
    @ViewBuilder private var talkPhotoItems: some View {
        Button { tools.canvas?.startPhotoText(camera: true, atEnd: tools.talkMode, talk: true) } label: {
            Label("Take Photo (No Flash)", systemImage: "camera")
        }
        Button { tools.canvas?.startPhotoText(atEnd: tools.talkMode, talk: true) } label: {
            Label("Scan Board or Slides (May Flash)", systemImage: "doc.viewfinder")
        }
        Button { tools.canvas?.startPhotoText(library: true, atEnd: tools.talkMode, talk: true) } label: {
            Label(Edition.isWalter ? "Choose Photos from a Talk" : "Choose Photos", systemImage: "photo.on.rectangle")
        }
        Divider()
        Toggle(isOn: $tools.talkMode) {
            Label("Talk Mode: Always at the End", systemImage: "text.append")
        }
    }

    /// Mathias' App, Vortragsmodus (Wunsch 15.12.): Antippen öffnet die Kamera ohne Blitz (ein Foto, das ganze Bild; der
    /// Blitz des Scanners war im Vortrag zu auffällig, Wunsch 15.12. abends). Lange drücken: auch der Scanner (Tafel oder
    /// Folien, mehrere Fotos nacheinander, gerade gerückt; sein Blitz steht auf Automatik, abschalten nur in ihm selbst),
    /// Fotos aus der Mediathek und „Talk Mode“ (die Fotos gehen ohne Nachfrage ans Ende, gefüllte Kamera). Ohne Talk Mode
    /// tippt er danach auf die Stelle oder auf „At the End“
    private func talkPhotoButton(_ wide: Bool) -> some View {
        Menu {
            talkPhotoItems
        } label: {
            Image(systemName: tools.talkMode ? "camera.fill" : "camera").cell(wide)
        } primaryAction: {
            tools.canvas?.startPhotoText(camera: true, atEnd: tools.talkMode, talk: true)
        }
        .accessibilityLabel("Photos from a Talk")
    }

    private func shareMenu(_ wide: Bool) -> some View {
        HStack(spacing: 4) {
            shareMenuButton(wide)
            // Außerhalb des Menüs: dessen Beschriftung zeigt nur Symbole, die Zahl fehlte sonst
            if let n = tools.guests, n > 0 {
                Image(systemName: "eye").font(.caption)
                Text("\(n)").font(.caption.weight(.semibold))
            }
        }
    }

    private func shareMenuButton(_ wide: Bool) -> some View {
        Menu {
            // Graue Schrift sieht nur Mathias (Wunsch 18.12., PrivateInk): Der Link, geteilte Ordner und diese Exporte zeigen
            // sie nicht; die Überschrift sagt es (Walters Ausgabe kennt kein privates Grau)
            if Edition.isWalter {
                sharingItems
            } else {
                Section("Gray ink is only visible to you") { sharingItems }
            }
            if !Edition.isWalter {
                Divider()
                Menu {
                    Button { share(.sendTo("claude")) } label: { Label("This Page", systemImage: "doc") }
                    Button { share(.sendDocumentTo("claude")) } label: { Label("Whole Document", systemImage: "doc.on.doc") }
                } label: { Label("Send to Claude", systemImage: "tray.and.arrow.up") }
                Menu {
                    Button { share(.sendTo("chatgpt")) } label: { Label("This Page", systemImage: "doc") }
                    Button { share(.sendDocumentTo("chatgpt")) } label: { Label("Whole Document", systemImage: "doc.on.doc") }
                } label: { Label("Send to ChatGPT", systemImage: "tray.and.arrow.up") }
            }
        } label: {
            Image(systemName: "square.and.arrow.up").cell(wide)
        }
    }

    /// Live-Teilen per Link (auch in Walters App, Wunsch 6.12. abends; dort nur keine Ausgänge an Claude und ChatGPT) und die
    /// Exporte als PDF oder Bild
    @ViewBuilder private var sharingItems: some View {
        Button { tools.canvas?.startLiveSharing() } label: { Label("Share Live (Link)", systemImage: "link") }
        if tools.guests != nil {
            Button(role: .destructive) { tools.canvas?.stopLiveSharing() } label: {
                Label("Stop Live Sharing", systemImage: "xmark.circle")
            }
        }
        Divider()
        Button { share(.pagePDF) } label: { Label("This Page as PDF", systemImage: "doc") }
        Button { share(.pageImage) } label: { Label("This Page as Image", systemImage: "photo") }
        Button { share(.documentPDF) } label: { Label("Everything as PDF", systemImage: "doc.on.doc") }
    }

    private func share(_ kind: ShareKind) {
        guard let canvas = tools.canvas else { return }
        let b = canvas.view.bounds
        canvas.share(kind, from: CGRect(x: b.midX, y: 60, width: 1, height: 1))
    }

    /// Stift, Zeigestift, Radierer und Lasso in einem Menü; zeigt das aktuelle Werkzeug
    private func modeMenu(_ wide: Bool) -> some View {
        Menu {
            Button { tools.mode = .pen } label: { Label("Pen", systemImage: "pencil.tip") }
            if !Edition.isWalter {
                Button { tools.mode = .pointer } label: { Label("Pointer", systemImage: "scribble") }
            }
            Button { tools.mode = .eraser } label: { Label("Eraser", systemImage: "eraser") }
            Button { tools.mode = .lasso } label: { Label("Lasso", systemImage: "lasso") }
            Divider()
            removeClaudeNotesButton
            removeClaudeMarksButton
        } label: {
            Image(systemName: Self.symbol(for: tools.mode))
                .foregroundStyle(tools.mode == .pointer ? Color(uiColor: PointerOverlay.ownColor) : Color.primary)
                .padding(5)
                .background(tools.mode == .pen ? Color.clear : Color.primary.opacity(0.12), in: RoundedRectangle(cornerRadius: 7))
                .cell(wide)
        }
    }

    private static func symbol(for mode: ToolMode) -> String {
        switch mode {
        case .pen: return "pencil.tip"
        case .pointer: return "scribble"
        case .eraser: return "eraser"
        case .lasso: return "lasso"
        }
    }

    private func modeButton(_ mode: ToolMode, symbol: String, tint: Color? = nil) -> some View {
        Button {
            tools.mode = tools.mode == mode ? .pen : mode
        } label: {
            modeLabel(mode, symbol: symbol, tint: tint)
        }
    }

    private func modeLabel(_ mode: ToolMode, symbol: String, tint: Color? = nil) -> some View {
        Image(systemName: symbol)
            .foregroundStyle(tint ?? Color.primary)
            .padding(5)
            .background(tools.mode == mode ? Color.primary.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 7))
    }

    /// Radierer: Antippen schaltet ihn ein und aus wie die anderen Werkzeuge. Lang drücken zeigt „Remove Claude's
    /// Notes“ (Wunsch 9.12.: Claudes Notizen am Ende auf einmal entfernen, seine Schrift bleibt) und „Remove Claude's
    /// Marks“ (Wunsch 18.12.: alle Sprechblasen von Fragen an Claude auf einmal löschen)
    private var eraserButton: some View {
        Menu {
            removeClaudeNotesButton
            removeClaudeMarksButton
        } label: {
            modeLabel(.eraser, symbol: "eraser")
        } primaryAction: {
            tools.mode = tools.mode == .eraser ? .pen : .eraser
        }
        .menuIndicator(.hidden)
        .accessibilityLabel("Eraser")
    }

    private var removeClaudeNotesButton: some View {
        Button(role: .destructive) { tools.removeClaudeNotes() } label: {
            Label("Remove Claude's Notes", systemImage: "eraser.line.dashed")
        }
    }

    private var removeClaudeMarksButton: some View {
        Button(role: .destructive) { tools.removeClaudeMarks() } label: {
            Label("Remove Claude's Marks", systemImage: "bubble.left")
        }
    }

    private var divider: some View {
        Rectangle().fill(Color.primary.opacity(0.15)).frame(width: 1, height: 20)
    }

    private var colorButtons: some View {
        ForEach(ToolState.colors.indices, id: \.self) { i in
            let selected = tools.mode == .pen && tools.colorIndex == i
            Circle()
                .fill(Color(uiColor: ToolState.colors[i]))
                .frame(width: 20, height: 20)
                .padding(3)
                .overlay(Circle().stroke(Color.primary.opacity(selected ? 0.6 : 0), lineWidth: 1.5))
                .contentShape(Circle())
                .onTapGesture {
                    tools.colorIndex = i
                    tools.mode = .pen
                }
        }
    }

    /// Die Dicken gelten auch für den Radierer (Wunsch 9.12.): Beim Radieren stehen sie als Ringe für seine Größe, und
    /// Antippen lässt ihn an
    private var widthButtons: some View {
        ForEach(ToolState.widths.indices, id: \.self) { i in
            let selected = tools.widthIndex == i
            let d = (tools.mode == .eraser ? ToolState.eraserDots : ToolState.widthDots)[i]
            Group {
                if tools.mode == .eraser {
                    Circle().strokeBorder(Color.primary.opacity(selected ? 0.9 : 0.35), lineWidth: 1.5)
                } else {
                    Circle().fill(Color.primary.opacity(selected ? 0.9 : 0.3))
                }
            }
            .frame(width: d, height: d)
            .frame(width: 24, height: 24)
            .contentShape(Rectangle())
            .onTapGesture { tools.selectWidth(i) }
        }
    }

    /// Am iPhone ist zu wenig Platz: Farbe und Dicke je als kleines Menü. Zwei eigene Felder der Leiste (Group statt
    /// HStack): In der breiten Leiste bekommt so jedes so viel Platz wie die anderen
    private func compactPickers(_ wide: Bool) -> some View {
        Group {
            Menu {
                ForEach(ToolState.colors.indices, id: \.self) { i in
                    Button {
                        tools.colorIndex = i
                        tools.mode = .pen
                    } label: {
                        Label(ToolState.colorNames[i], systemImage: "circle.fill")
                    }
                }
            } label: {
                Self.dot(ToolState.colors[tools.colorIndex], diameter: 20).cell(wide)
            }
            // Schmales iPad: wie bisher etwas mehr Abstand zwischen Farbe und Dicke
            .padding(.trailing, wide ? 0 : 7)
            Menu {
                ForEach(ToolState.widths.indices, id: \.self) { i in
                    Button(tools.mode == .eraser ? "Eraser Size \(i + 1)" : "Width \(i + 1)") { tools.selectWidth(i) }
                }
            } label: {
                Self.dot(colorScheme == .dark ? .white : UIColor(white: 0.1, alpha: 1),
                         diameter: (tools.mode == .eraser ? ToolState.eraserDots : ToolState.widthDots)[tools.widthIndex],
                         ring: tools.mode == .eraser).cell(wide)
            }
        }
    }

    /// Ein gefüllter Kreis als fertiges Bild (24 × 24 Punkte): Die Beschriftung eines Menüs zeigt ein Bild verlässlich
    /// so, wie es ist; der Punkt für die Dicke war als Form darin am iPhone nicht zu sehen. `ring`: nur der Rand (beim
    /// Radieren steht die Dicke für seine Größe)
    private static func dot(_ color: UIColor, diameter: CGFloat, ring: Bool = false) -> some View {
        let box: CGFloat = 24
        let image = UIGraphicsImageRenderer(size: CGSize(width: box, height: box)).image { _ in
            let rect = CGRect(x: (box - diameter) / 2, y: (box - diameter) / 2, width: diameter, height: diameter)
            if ring {
                color.setStroke()
                let path = UIBezierPath(ovalIn: rect.insetBy(dx: 0.75, dy: 0.75))
                path.lineWidth = 1.5
                path.stroke()
            } else {
                color.setFill()
                UIBezierPath(ovalIn: rect).fill()
            }
        }
        return Image(uiImage: image.withRenderingMode(.alwaysOriginal)).renderingMode(.original)
    }
}

/// Text von Fotos (Walters Wunsch 15.12.): Bitte, auf die Stelle zu tippen, an die der Text der Zettel soll, mit
/// „Cancel“. Im Vortragsmodus (Mathias' App) davor „At the End“ (`onEnd`)
struct PhotoPrompt: View {
    let text: String
    let onCancel: () -> Void
    var onEnd: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: "hand.point.up.left")
            Text(text)
                .font(.callout.weight(.medium))
                .multilineTextAlignment(.leading)
            if let onEnd {
                Button("At the End", action: onEnd)
                    .font(.callout.weight(.semibold))
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
            }
            Button("Cancel", action: onCancel)
                .font(.callout.weight(.semibold))
                .buttonStyle(.bordered)
                .controlSize(.small)
        }
        .padding(.leading, 14).padding(.trailing, 8).padding(.vertical, 7)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 17, style: .continuous))
        .shadow(color: .black.opacity(0.12), radius: 6, y: 2)
    }
}

/// Minimalmenü am iPad (Wunsch 13.12.: „Für die iPads, bei denen kein Pencil Pro ist, der auf Drücken reagiert, wäre es
/// schön, wenn man umschalten kann zwischen dem vollen Menü und einem Minimalmenü“, darin nur Stift, Radierer, Lasso und
/// zurück zum großen Menü, „auf der linken Seite des Blattes ungefähr in 2/3 Höhe und 4 eher kleine Icons … ganz am
/// linken Rand“). Kleine Symbole untereinander in einer Spalte, die am Rand anliegt (rechts abgerundet); ihre Mitte steht
/// auf 2/3 der Fensterhöhe, von unten gemessen. Das aktuelle Werkzeug ist hinterlegt (den Zeigestift gibt es nur in der
/// ganzen Leiste, dann keins). Der Radierer wie in der Leiste: Antippen schaltet ihn ein und aus, lang drücken zeigt
/// „Remove Claude's Notes“ und „Remove Claude's Marks“. Farbe und Dicke bleiben, wie sie in der ganzen Leiste
/// eingestellt sind. Auf iPads mit Pencil Pro gibt es das Minimalmenü nicht: Dort blendet ein Tipp auf den Akku das
/// Menü ganz aus (Wunsch 15.12.)
struct MiniMenu: View {
    @ObservedObject var tools: ToolState

    /// Breite der Spalte samt Rand (EditorView legt sie damit an den Rand)
    static let width: CGFloat = 40
    /// Wo ihre Mitte steht: Anteil der Fensterhöhe, von unten gemessen
    static let heightFraction: CGFloat = 2.0 / 3.0
    private static let cell: CGFloat = 32

    var body: some View {
        VStack(spacing: 2) {
            Button { tools.mode = .pen } label: { symbol("pencil.tip", active: tools.mode == .pen) }
                .accessibilityLabel("Pen")
            Menu {
                Button(role: .destructive) { tools.removeClaudeNotes() } label: {
                    Label("Remove Claude's Notes", systemImage: "eraser.line.dashed")
                }
                Button(role: .destructive) { tools.removeClaudeMarks() } label: {
                    Label("Remove Claude's Marks", systemImage: "bubble.left")
                }
            } label: {
                symbol("eraser", active: tools.mode == .eraser)
            } primaryAction: {
                tools.mode = tools.mode == .eraser ? .pen : .eraser
            }
            .menuIndicator(.hidden)
            .accessibilityLabel("Eraser")
            Button { tools.mode = tools.mode == .lasso ? .pen : .lasso } label: {
                symbol("lasso", active: tools.mode == .lasso)
            }
            .accessibilityLabel("Lasso")
            Button { tools.menuCollapsed = false } label: {
                symbol("arrow.up.left.and.arrow.down.right", active: false)
            }
            .accessibilityLabel("Full Toolbar")
        }
        .tint(.primary)
        .padding(.vertical, 4)
        .padding(.leading, 2)
        .padding(.trailing, Self.width - Self.cell - 2)
        .background(.regularMaterial,
                    in: UnevenRoundedRectangle(bottomTrailingRadius: 12, topTrailingRadius: 12, style: .continuous))
        .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
    }

    private func symbol(_ name: String, active: Bool) -> some View {
        Image(systemName: name)
            .font(.system(size: 15))
            .frame(width: Self.cell, height: Self.cell)
            .background(active ? Color.primary.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 7))
            .contentShape(Rectangle())
    }
}

/// Suchfeld unter der Leiste (Wunsch 5.12.): Eingabe, Stand („3 of 12“), voriger und nächster Treffer, schließen.
/// Gesucht wird beim Tippen (auch mit dem Pencil ins Feld geschrieben); Enter zeigt den aktuellen Treffer und schließt
/// die Tastatur, weiter geht es mit den Pfeilen. Mit Tastatur: Cmd+G und Shift+Cmd+G, Esc schließt
struct FindBar: View {
    @ObservedObject var tools: ToolState
    @FocusState private var focused: Bool
    @Environment(\.horizontalSizeClass) private var sizeClass
    static let height: CGFloat = 44

    var body: some View {
        HStack(spacing: 4) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField("Search in this PDF", text: $tools.findText)
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
                .textInputAutocapitalization(.never)
                .submitLabel(.search)
                .focused($focused)
                .onSubmit { tools.canvas?.submitFind() }
                .padding(.leading, 4)
            if !tools.findStatus.text.isEmpty {
                Text(tools.findStatus.text)
                    .font(.footnote.monospacedDigit())
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.horizontal, 4)
            }
            button("chevron.up", label: "Previous Match") { tools.canvas?.stepFind(-1) }
                .disabled(!tools.findStatus.canStep)
                .keyboardShortcut("g", modifiers: [.command, .shift])
            button("chevron.down", label: "Next Match") { tools.canvas?.stepFind(1) }
                .disabled(!tools.findStatus.canStep)
                .keyboardShortcut("g", modifiers: .command)
            button("xmark", label: "Close Search") { tools.closeFind() }
                .keyboardShortcut(.cancelAction)
        }
        .font(.body)
        .tint(.primary)
        .padding(.leading, 14)
        .padding(.trailing, 6)
        .frame(height: Self.height)
        // Am iPad ein festes Feld in der Mitte, am iPhone über die Breite wie die Leiste
        .frame(maxWidth: sizeClass == .compact ? 600 : 440)
        .background(.regularMaterial, in: Capsule())
        .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
        .onAppear { DispatchQueue.main.async { focused = true } }
        .onChange(of: tools.findFocusRequest) { _, _ in focused = true }
        .onChange(of: tools.findText) { _, text in tools.canvas?.findTextChanged(text) }
    }

    private func button(_ symbol: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol)
                .font(.body.weight(.medium))
                .frame(width: 36, height: 36)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(label)
    }
}

/// Fläche des Pfeils: links halbrund wie das Ende der Leiste, damit Striche gleich daneben auf die Leinwand gehen
private struct LeadingCapsule: Shape {
    func path(in rect: CGRect) -> Path {
        UnevenRoundedRectangle(topLeadingRadius: rect.height / 2, bottomLeadingRadius: rect.height / 2).path(in: rect)
    }
}

private extension View {
    /// Hintergrund der Leiste: undurchsichtig mit leichtem Schatten, wie vor dem 19.11. (Wunsch 25.11.: halbdurchsichtig
    /// war zu unruhig). Die Tabs bleiben halbdurchsichtig
    func barBackground() -> some View {
        background(.regularMaterial, in: Capsule())
            .shadow(color: .black.opacity(0.08), radius: 6, y: 2)
    }

    /// Ein Feld der breiten Leiste am iPhone: so breit, wie Platz ist (alle gleich), und 44 Punkte hoch; die ganze
    /// Fläche nimmt das Tippen an, nicht nur das Symbol
    @ViewBuilder func cell(_ wide: Bool) -> some View {
        if wide {
            frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
        } else {
            self
        }
    }
}
