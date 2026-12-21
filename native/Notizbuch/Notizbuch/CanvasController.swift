import UIKit
import PencilKit
import PDFKit
import Combine

/// Die Schreibfläche: ein PKCanvasView (scrollt und zoomt selbst), darunter die Seiten.
/// Am iPad schreibt nur der Pencil, der Finger scrollt; am iPhone schreibt auch der Finger, gescrollt wird mit zwei.
///
/// Gespeichert wird in Seitenpunkten (Seite = 768 breit). Auf dem Bildschirm liegt die Zeichnung
/// dagegen in Bildschirmpunkten (Faktor `k`), damit PencilKit bei Zoom 1 nativ und scharf rendert
/// und nicht ein kleineres Bild hochskaliert.
final class CanvasController: UIViewController, PKCanvasViewDelegate, UIPencilInteractionDelegate {
    /// Drücken am Pencil Pro (ToolState.squeeze): Lasso ↔ Stift, in beiden Ausgaben (seit 15.12.)
    var onSqueeze: () -> Void = {}
    var onToggleEraser: () -> Void = {}
    /// Pencil Pro zweimal hin und her gedreht: Lasso ↔ Stift
    var onToggleLasso: () -> Void = {}
    var onFlash: (String) -> Void = { _ in }
    /// Hinweis mit eigener Anzeigedauer; leerer Text blendet ihn aus
    var onFlashTimed: (String, Double) -> Void = { _, _ in }
    var onGuests: (Int?) -> Void = { _ in }
    /// Ist das Dokument aus LaTeX gesetzt? Dann zeigt die Leiste die Kamera (Walters Wunsch 15.12.: Text von Fotos von
    /// Papierzetteln, PaperPhotos.swift; Mathias' Vortragsmodus); gemeldet mit jedem neuen PDF
    var onLaTeX: (Bool) -> Void = { _ in }
    /// Text von Fotos: die Bitte, auf die Stelle zu tippen (nil: keine mehr); dazu, ob daneben „At the End“ steht (Fotos
    /// aus einem Vortrag)
    var onPhotoPrompt: (String?, Bool) -> Void = { _, _ in }
    /// Zahl der Fotoaufträge dieses Dokuments, an denen Claude noch arbeitet (oder die noch hinauf müssen); die Leiste
    /// zeigt sie neben der Kamera (Vortragsmodus, Wunsch 15.12.; seit 19.12. abends in beiden Ausgaben)
    var onPhotoQueue: (Int) -> Void = { _ in }
    /// Für die offene Seitenübersicht: fremde Striche oder Seitenänderungen sind angekommen
    var onPagesChanged: (() -> Void)?

    let doc: NoteDocument
    private let store: DocumentStore
    private let sync: SyncEngine
    let canvas = InkCanvasView()
    private let pagesView = UIView()
    private(set) var pdf: CGPDFDocument? {
        didSet {
            guard pdf !== oldValue else { return }
            linksChanged()
            findPDFChanged()
            photoTextChanged()
        }
    }
    /// Ob `pdf` vom Helfer aus LaTeX gesetzt ist (einmal je PDF nachgesehen). Nie in einer Kopie: Ihr PDF trägt die
    /// Marken des Originals, aber der Mac setzt nur das Original neu (Edit, Typeset, Lücken gingen dort ins Leere)
    private var latexCheck: (pdf: CGPDFDocument, isLaTeX: Bool)?
    var isLaTeXDocument: Bool {
        guard let pdf, doc.copiedFrom == nil else { return false }
        if let check = latexCheck, check.pdf === pdf { return check.isLaTeX }
        let value = PDFSections.isLaTeX(pdf)
        latexCheck = (pdf, value)
        return value
    }
    private var pageCount: Int
    private(set) var layout = PageLayout.notebook(pages: 1)
    /// Bildschirmpunkte pro Seitenpunkt bei Zoom 1 (Seite füllt die Breite)
    private(set) var k: CGFloat = 0
    private var pendingSave: DispatchWorkItem?
    private var dirty = false
    /// Eingefügte fremde Striche, die noch nicht in der Datei sind. Gespeichert wird dann höchstens einmal pro
    /// Sekunde statt nach jedem fremden Strich (die ganze Zeichnung zu schreiben kostet bei großen Dokumenten)
    private var remoteUnsaved = false
    private var remoteSave: DispatchWorkItem?
    private var settingDrawing = false
    /// Stand nach dem letzten Setzen oder Speichern; ein gleicher Stand wird nicht noch einmal gespeichert
    private var baseline: PKDrawing?
    /// Seit dem letzten Setzen oder Speichern mit einem Werkzeug gearbeitet (dann sicher eine echte Änderung)
    private var toolUsedSinceSave = false

    private var inkColor = UIColor.black
    private var inkWidth: CGFloat = 2
    /// Dünnste Stufe: Feinstift mit fester Breite statt des Stifts mit Druck
    private var inkFine = false
    private var erasing = false
    private var lasso = false
    private var pointing = false
    private let pointerGesture = PointerGesture()
    private let pointerOverlay = PointerOverlay()
    /// Kennung dieses Geräts für Zeigestift-Linien (gilt bis zum Schließen)
    private let pointerAuthor = String(UUID().uuidString.prefix(8))
    private var pointerCount = 0
    private var pointerLine: String?
    private var pointerUnsent: [CGPoint] = []
    private var lastPointerSend = Date.distantPast
    private var pointerFlush: DispatchWorkItem?
    /// Claude fragen: merkt sich den Weg des Lassos (PencilKit verrät seine Auswahl nicht)
    private let lassoTracker = LassoTracker()
    /// Der zuletzt gezogene Weg des Lassos (Seitenpunkte)
    private var lassoPath: LassoPath?
    /// Ask per Sprache (Wunsch 19.12.): das offene Feld zum Sprechen, seine Stelle und die Aufnahme
    private var voice: VoiceSession?
    /// Rechteck des vorigen Lassos (Seitenpunkte), wenn ein gerader Zug danach seine Auswahl verschob (lassoEnded):
    /// Seine Größe taugt noch, um die Liste neben die verschobene Auswahl zu legen; sonst nichts
    private var movedLasso: CGRect?
    /// Die Zeichnung, als das letzte Lasso gezogen wurde, mit ihrem k: Was seither dazukam oder sich bewegte, ist danach
    /// die Auswahl (eingesetzt, dupliziert, verschoben), bis ein neues Lasso gezogen wird (selectionInkOnCanvas). Neu
    /// gesetzt auch, wenn es gerade keine Auswahl gibt (rebaseLassoDrawing)
    private var lassoDrawing: (drawing: PKDrawing, k: CGFloat)?
    /// ∞ mit dem Lasso: die Zeichnung beim Aufsetzen des laufenden Wegs (ein Wert, kostet nichts) und `k` dazu. Liegen
    /// Striche danach verschoben, hat der Weg eine Auswahl verschoben (strokesMoved)
    private var lassoStart: (drawing: PKDrawing, k: CGFloat)?
    /// Gezogene Wege des Lassos (ohne Antippen), und wann zuletzt einer endete (auch Antippen)
    private var lassoPaths = 0
    private var lastLassoEnd = Date.distantPast
    /// Der Weg des letzten ∞ (gezählt wie lassoPaths): Nur seine Entscheidung gibt PencilKits Menü wieder frei
    private var lastInfinity = 0
    /// ∞, über die noch nicht entschieden ist (ihr Weg), und die Zeichnung beim ersten Aufsetzen danach oder vor den
    /// ersten fremden Änderungen danach (applyPending): Was erst ein späterer Weg oder ein anderes Gerät verschiebt,
    /// geht nicht auf ihr Konto
    private var infinitiesWaiting = Set<Int>()
    private var infinityNext: [Int: (drawing: PKDrawing, k: CGFloat)] = [:]
    /// Die Markierungen der Fragen an Claude, über der Tinte
    private let askOverlay = AskOverlay()
    /// Was Claude bei „Claude schreiben lassen“ ins Dokument geschrieben hat: über den Seiten, unter der Tinte
    private let notesOverlay = NotesOverlay()
    /// Text von Fotos (Walters Wunsch 15.12.): die Fotos der Zettel (JPEG), bis er auf die Stelle getippt hat, an die
    /// ihr Text soll (nil: keine). Solange zeichnet nichts, und Antippen mit Pencil oder Finger wählt die Stelle
    private var photoPlacement: [Data]?
    /// Die wartenden Fotos (photoPlacement) sind aus einem Vortrag (Tafel, Folien: Vortragsmodus), nicht von Papierzetteln.
    /// In Mathias' App immer; Walters App kennt seit 19.12. abends beides (Kamera-Menü mit zwei Abschnitten)
    private var photoTalk = false
    private let photoTap = UITapGestureRecognizer()
    /// Zuletzt gemeldete Zahl offener Fotoaufträge (onPhotoQueue; −1: noch keine)
    private var photoQueueShown = -1
    #if DEBUG
    /// Nur für Tests: Die nächste Frage mit Fotos trägt einen um eins älteren Seitenstand, wie wenn der Mac das Dokument
    /// neu setzte, während sie hinaufging (debug/photos…&stalepv)
    var debugStalePhotoPV = false
    #endif
    /// Lücken in LaTeX-Dokumenten (Gaps.swift): Streifen unter der Tinte, Knöpfe „Typeset“ und „×“ darüber
    private let gapOverlay = GapOverlay()
    /// Stand der Lücken am Server (nil: noch nicht geholt, oder kein LaTeX-Dokument)
    private var gapState: GapState?
    /// Eigene Aufträge für Lücken, bis ihr Ergebnis hier zu sehen ist (das neue PDF ist da) oder sie scheiterten
    private var gapLocal: [String: LocalGapOp] = [:]
    /// Gescheiterte Aufträge, deren Meldung schon erschien
    private var gapFailuresShown = Set<String>()
    private var gapFetch: Task<Void, Never>?
    /// Neu nachsehen, ob in den Lücken Handschrift steht („Typeset“ statt „×“), kurz nach dem Schreiben
    private var gapInkCheck: DispatchWorkItem?
    /// Suche im gedruckten Text des PDFs (Lupe in der Leiste): Stand und Treffer, über den Seiten unter der Tinte
    let finder = PDFFinder()
    /// So viel ist der untere Rand der Leinwand gerade größer, weil die Tastatur der Suche sie verdeckt
    fileprivate var findKeyboardInset: CGFloat = 0
    /// Stand der Suche fürs Feld unter der Leiste („3 of 12“ …)
    var onFindStatus: (FindStatus) -> Void = { _ in }
    private let askTap = MarkTapGesture()
    /// Zwei Finger auf einer Lasso-Auswahl: vergrößern, verkleinern, drehen (SelectionTransform.swift)
    private let selectionPinch = SelectionPinchGesture()
    /// Die laufende Verformung der Auswahl mit zwei Fingern: PencilKits Auswahl und wo die Finger aufsetzten
    /// (Leinwandpunkte der Zeichnung)
    private var reshape: (selection: PencilKitSelection, start: (CGPoint, CGPoint))?
    #if DEBUG
    /// debug/lassoxform mit end=0: der Versuch, der noch auf finish=end|cancel wartet
    private var debugReshape: (selection: PencilKitSelection, before: PKDrawing, desired: CGAffineTransform)?
    #endif
    /// Die Sprechblase, die gerade gezogen wird, und wo der Finger oder Pencil sie gepackt hat (Abstand zu ihrer Mitte)
    private var markDrag: (id: String, grip: CGPoint)?
    private var askWatch: AnyCancellable?
    private weak var answerCard: AnswerCardController?
    /// Beantwortete Fragen beim letzten Zeichnen der Markierungen (nil: noch nie gezeichnet)
    private var knownAnswered: Set<String>?
    /// Ebenso zurückgenommene Aufträge („Undo Edit“): Kommt eins dazu, sagt es die App
    private var knownUndone: Set<String>?
    /// Mit „Remove Claude's Marks“ Weggeräumtes, solange Rückgängig es zurückholen kann (gehalten vom Rückgängig-Stapel,
    /// hier nur schwach: zum endgültigen Löschen, wenn die App in den Hintergrund geht)
    private let markClearings = NSHashTable<MarkClearing>.weakObjects()
    private var viewOnly = false
    private let eraserGesture = EraserGesture()
    private let eraserCursor = UIView()
    private var eraseStart: PKDrawing?
    private var lastErasePoint: CGPoint?
    /// Radius des Radierers in Bildschirmpunkten: je nach eingestellter Dicke (ToolState.eraserRadii, Wunsch 9.12.), am
    /// Anfang so groß wie bis dahin immer
    private var eraserRadius: CGFloat = 8
    /// Links im PDF, die an eine Stelle im Dokument führen, je Seite (nil: noch nicht gelesen)
    private var linkSpots: [[LinkSpot]]?
    private var linkScan: Task<Void, Never>?
    /// Zählt die PDFs dieser Leinwand: Was das Lesen eines älteren findet, gilt nicht mehr
    private var linkGeneration = 0
    /// Der Radierer setzte auf einem Link auf und wartet, ob er still bleibt
    private var linkHold: LinkHold?
    /// In dieser Berührung kam die Vorschau: Bis zum Abheben radiert der Radierer nichts mehr
    private var linkPreviewTouch = false
    /// Die Vorschau erscheint, sobald ihre Bilder fertig sind. Eine neue Berührung des Radierers, ein anderes Werkzeug,
    /// ein neues PDF oder ein inzwischen geöffnetes Fenster (etwa eine Antwort) bricht das ab: Sie soll nie mitten in
    /// etwas anderem auftauchen
    private var linkPresentation: Task<Void, Never>?
    /// Das offene Fenster einer Vorschau (eine Stelle im PDF oder eine Seite im Internet)
    private weak var linkPreview: UIViewController?
    /// Kreis um den Radierer, der sich bis zur Vorschau füllt
    private let holdRing = CAShapeLayer()
    /// Kurzes Tippen im Pencil Pro (am iPhone im Gerät), wenn die Vorschau kommt (UICanvasFeedbackGenerator, ab iOS 17.5)
    private var holdFeedback: AnyObject?

    /// Der Radierer wartet auf einem Link, ob er still bleibt
    private struct LinkHold {
        let goal: LinkGoal
        /// Wo er aufsetzte: in der Ansicht (für den Spielraum) und in der Zeichnung (ohne Zoom, zum Radieren: Der Zoom
        /// kann sich während des Wartens noch ändern, etwa wenn er nach dem Aufziehen zurückfedert)
        let viewPoint: CGPoint
        let drawingPoint: CGPoint
        let timers: [DispatchWorkItem]
        /// Bilder der Vorschau einer Stelle im PDF: Sie werden ab dem Erscheinen des Kreises im Hintergrund gezeichnet
        var images: Task<LinkPreviewImages?, Never>?
    }

    /// Ein ∞ mit dem Lasso, dessen Weg PencilKit vielleicht noch übernimmt (siehe infinityDrawn)
    private struct PendingInfinity: @unchecked Sendable {
        let match: InfinityMatch
        /// Die Zeichnung beim Aufsetzen und ihr `k`
        let before: PKDrawing
        let k: CGFloat
        /// Gezogene Wege des Lassos bis einschließlich diesem
        let path: Int
        let ended: Date
        /// toolUses an seinem Ende (sein eigenes Werkzeug ist mitgezählt)
        let toolUses: Int
    }

    private var isPad: Bool { UIDevice.current.userInterfaceIdiom == .pad }

    /// Wo die Leinwand öffnet: zurück in einem Tab dort, wo er zuletzt stand (nil = oben)
    private let start: Viewport?
    /// Zusätzlicher Rand oben für die Tab-Zeile über der Leiste (am iPad für die eigene Zeile)
    private let topExtra: CGFloat
    /// Am iPad steht die eigene Zeile (Uhrzeit, Tabs, Akku) an Stelle der Statusleiste des Systems
    private let ownStatusLine: Bool

    init(doc: NoteDocument, store: DocumentStore, sync: SyncEngine, start: Viewport? = nil, topExtra: CGFloat = 0,
         ownStatusLine: Bool = false) {
        self.doc = doc
        self.store = store
        self.sync = sync
        self.start = start
        self.topExtra = topExtra
        self.ownStatusLine = ownStatusLine
        pageCount = max(doc.pageCount, 1)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) wird nicht verwendet") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.90, green: 0.90, blue: 0.88, alpha: 1)

        canvas.frame = view.bounds
        canvas.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        canvas.backgroundColor = .clear
        canvas.isOpaque = false
        canvas.overrideUserInterfaceStyle = .light
        canvas.drawingPolicy = isPad ? .pencilOnly : .anyInput
        canvas.alwaysBounceVertical = true
        canvas.showsHorizontalScrollIndicator = false
        // Feste Ränder statt Safe Area: sonst springt die Seite, wenn Statusleiste und Menü ein- oder ausblenden
        canvas.contentInsetAdjustmentBehavior = .never
        canvas.minimumZoomScale = 1
        canvas.maximumZoomScale = 4
        canvas.delegate = self
        if isPad {
            // Der Pencil soll nie scrollen, nur schreiben oder radieren
            canvas.panGestureRecognizer.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        } else {
            canvas.panGestureRecognizer.minimumNumberOfTouches = 2
        }
        view.addSubview(canvas)

        // Die Seiten liegen im Scrollbereich hinter der Tinte und werden beim Zoomen mitskaliert
        pagesView.isUserInteractionEnabled = false
        pagesView.layer.anchorPoint = .zero
        canvas.insertSubview(pagesView, at: 0)
        // Notizen von Claude: gleich über den Seiten, unter der Tinte, wie die Seiten mitskaliert
        notesOverlay.layer.anchorPoint = .zero
        canvas.insertSubview(notesOverlay, aboveSubview: pagesView)
        // Treffer der Suche: gleich über den Seiten, unter den Notizen und der Tinte
        canvas.insertSubview(finder.overlay, aboveSubview: pagesView)
        // Lücken (LaTeX): Streifen gleich über den Seiten, unter der Tinte
        canvas.insertSubview(gapOverlay.bands, aboveSubview: pagesView)
        finder.anchor = { [weak self] in self?.findAnchor() ?? (0, 0) }
        finder.onReveal = { [weak self] in self?.revealFind($0) }
        finder.onStatus = { [weak self] in self?.onFindStatus($0) }
        finder.onKeyboard = { [weak self] in self?.findKeyboardChanged() }

        // Eigener Radierer: kleiner Kreis, löscht jeden Strich, den der Kreis berührt
        eraserGesture.addTarget(self, action: #selector(handleErase(_:)))
        eraserGesture.isEnabled = false
        if isPad { eraserGesture.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)] }
        // Eine Vorschau eines Links, die noch auf ihre Bilder wartet, käme sonst mitten in diese neue Berührung
        eraserGesture.onTouchDown = { [weak self] in self?.cancelLinkPresentation() }
        canvas.addGestureRecognizer(eraserGesture)

        // Zeigestift: leuchtende Linien über allem, verblassen nach etwa zehn Sekunden
        pointerOverlay.layer.anchorPoint = .zero
        canvas.addSubview(pointerOverlay)
        pointerGesture.space = pointerOverlay
        pointerGesture.addTarget(self, action: #selector(handlePointer(_:)))
        pointerGesture.isEnabled = false
        if isPad { pointerGesture.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)] }
        canvas.addGestureRecognizer(pointerGesture)

        // Claude fragen: Weg des Lassos mitschreiben, ohne PencilKit aufzuhalten (Pencil am iPad, Finger am iPhone)
        lassoTracker.cancelsTouchesInView = false
        lassoTracker.delaysTouchesBegan = false
        lassoTracker.delaysTouchesEnded = false
        lassoTracker.space = pagesView
        lassoTracker.onBegan = { [weak self] in self?.lassoBegan() }
        lassoTracker.onEnded = { [weak self] in self?.lassoEnded($0) }
        lassoTracker.isEnabled = false
        if isPad { lassoTracker.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)] }
        canvas.addGestureRecognizer(lassoTracker)
        canvas.selectionMenuItems = { [weak self] context in self?.askMenuItems(context) ?? [] }
        canvas.selectionArea = { [weak self] in self?.lassoAreaOnCanvas() }
        canvas.selectionInk = { [weak self] in self?.selectionInkOnCanvas() }
        canvas.onSelectionAhead = { [weak self] in self?.rebaseLassoDrawing() }
        canvas.onPanelHover = { [weak self] hovering in self?.panelHover(hovering) }
        // Zwei Finger auf einer Lasso-Auswahl vergrößern, verkleinern und drehen sie (Wunsch 13.12.); nur Finger
        selectionPinch.space = pagesView
        selectionPinch.drawing = canvas.drawingGestureRecognizer
        selectionPinch.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue)]
        selectionPinch.grabs = { [weak self] a, b in self?.pinchGrabs(a, b) ?? false }
        selectionPinch.addTarget(self, action: #selector(handleSelectionPinch(_:)))
        selectionPinch.isEnabled = false
        canvas.addGestureRecognizer(selectionPinch)
        // Knöpfe an den Lücken über der Tinte, darüber die Markierungen der Fragen; Antippen öffnet die Antwort
        canvas.addSubview(gapOverlay.controls)
        canvas.addSubview(askOverlay)
        askTap.drawing = canvas.drawingGestureRecognizer
        askTap.delegate = self
        askTap.addTarget(self, action: #selector(handleAskTap(_:)))
        canvas.addGestureRecognizer(askTap)
        // Text von Fotos: Antippen der Stelle, nur solange er sie wählt (photoPlacement)
        photoTap.addTarget(self, action: #selector(handlePhotoTap(_:)))
        photoTap.isEnabled = false
        canvas.addGestureRecognizer(photoTap)
        // Erst nach der Änderung zeichnen (nicht mitten darin): Was dabei passiert, darf die Fragen wieder ändern
        askWatch = sync.asks.$revisions
            .map { [id = doc.id] in $0[id] ?? 0 }
            .removeDuplicates()
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.reloadAskMarks() }

        let hover = UIHoverGestureRecognizer(target: self, action: #selector(handleHover(_:)))
        canvas.addGestureRecognizer(hover)
        appHover = hover

        sizeEraserCursor()
        eraserCursor.layer.borderWidth = 1.5
        eraserCursor.layer.borderColor = UIColor(white: 0.35, alpha: 0.9).cgColor
        eraserCursor.backgroundColor = UIColor(white: 1, alpha: 0.35)
        eraserCursor.isUserInteractionEnabled = false
        eraserCursor.isHidden = true
        view.addSubview(eraserCursor)
        setUpHoldRing()
        if #available(iOS 17.5, *) { holdFeedback = UICanvasFeedbackGenerator(view: view) }

        if doc.kind == .pdf {
            pdf = CGPDFDocument(store.pdfURL(doc.id) as CFURL)
        }

        let pencil = UIPencilInteraction()
        pencil.delegate = self
        view.addInteraction(pencil)

        NotificationCenter.default.addObserver(self, selector: #selector(appWillResignActive),
                                               name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(appDidEnterBackground),
                                               name: UIApplication.didEnterBackgroundNotification, object: nil)

        // Ab jetzt landen entfernte Änderungen an diesem Dokument hier statt in der Datei
        sync.openController = self
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        // Verlassener Tab: meldet sich nicht wieder an, die nächste Leinwand ist schon offen
        guard !left else { return }
        if !appeared {
            appeared = true
            // Rückgängig gilt nur für diese Leinwand. Das Fenster teilt einen Stapel für alle: Schritte einer früheren
            // Leinwand (anderer Tab, geschlossenes Dokument) würden sonst auf deren nicht mehr sichtbare Zeichnung wirken
            canvas.undoManager?.removeAllActions()
        }
        if detached { reattach() }
        syncTimer?.invalidate()
        syncTimer = Timer.scheduledTimer(withTimeInterval: 3, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.syncTick() }
        }
        syncCycle()
        connectLive()
        sync.asks.refresh(doc.id)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let w = canvas.bounds.width
        guard w > 0 else { return }
        let newK = w / PageLayout.width
        guard abs(newK - k) > 0.0001 else { return }

        if k == 0 {
            // Erstes Layout: Ränder einmalig festlegen und Zeichnung laden (stehen Tabs über der Leiste, oben mehr Platz).
            // Mit der eigenen Zeile am iPad zählt die Statusleiste des Systems nicht: Sie wird ausgeblendet, ist es
            // beim ersten Layout aber vielleicht noch nicht
            let statusBar = ownStatusLine ? (view.window?.windowScene?.statusBarManager?.statusBarFrame.height ?? 0) : 0
            let top = max(view.safeAreaInsets.top - statusBar, 0) + 56 + topExtra
            canvas.contentInset = UIEdgeInsets(top: top, left: 0, bottom: view.safeAreaInsets.bottom + 24, right: 0)
            canvas.verticalScrollIndicatorInsets = canvas.contentInset
            // Erst Seiten und Größe der Leinwand, dann die Tinte: PencilKit legt seine Kacheln so gleich für die
            // endgültige Größe an. Kurz danach noch einmal neu aufbauen: Selten blieb eine Kachel sonst leer.
            k = newK
            relayout()
            // Zurück in einem Tab: Zoom wie zuletzt, auch das vor der Tinte
            if let zoom = start?.zoom, abs(zoom - 1) > 0.001 {
                canvas.zoomScale = min(max(zoom, canvas.minimumZoomScale), canvas.maximumZoomScale)
                updateContentSize()
            }
            setDrawing(store.loadDrawing(doc).transformed(using: CGAffineTransform(scaleX: newK, y: newK)))
            growIfNeeded()
            adoptRemotePageTarget()
            canvas.contentOffset = startOffset(top: top)
            redrawInkSoon()
            warmUpIDs()
            syncCycle()
        } else {
            // Drehen: Zeichnung auf die neue Breite umrechnen
            let f = newK / k
            let scale = CGAffineTransform(scaleX: f, y: f)
            // Der Vergleichsstand fürs Speichern gilt in Leinwandpunkten: mit umrechnen (bleibt er, weil etwas
            // ungespeichert ist, sähe das Speichern sonst einen Unterschied, wo keiner ist)
            if dirty { baseline = baseline?.transformed(using: scale) }
            setDrawing(canvas.drawing.transformed(using: scale))
            canvas.undoManager?.removeAllActions()
            k = newK
            updatePixelScale()
            updateContentSize()
            redrawInkSoon()
            // Alle Striche liegen jetzt anders: IDs im Hintergrund neu, nicht beim nächsten Strich
            warmUpIDs()
        }
        applyTool()
        // Das Feld zum Sprechen wieder neben seine Stelle
        if voice != nil { placeVoicePanel() }
    }

    /// PencilKit behält beim Drehen die alten Kacheln der Tinte; nach der Animation neu aufbauen lassen
    private var redrawWork: DispatchWorkItem?
    /// Wartet das ausstehende Neuzeichnen, bis der Pencil nicht mehr schwebt? Nur nach dem Radieren (handleErase):
    /// Setzen der Zeichnung unter dem schwebenden Pencil versteckt PencilKits Live-Leinwand, und der nächste Strich
    /// erschiene erst beim Absetzen. Alle anderen Anlässe hier (Öffnen, Drehen, Seitensprung, fremde Striche, neue
    /// Seitenordnung) warten nicht; das Neuzeichnen nach einem ∞ wartet für sich (redrawAfterInfinity)
    private var redrawWaitsForPencil = false
    private func redrawInkSoon(waitForPencil: Bool = false) {
        // Kommen mehrere Anlässe zusammen, wartet das Neuzeichnen nur, wenn alle warten dürfen
        redrawWaitsForPencil = waitForPencil && (redrawWork == nil || redrawWaitsForPencil)
        redrawWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self else { return }
            // Nicht mitten in einem Strich, sonst ginge er verloren. Auch nicht, solange die Liste einer Lasso-Auswahl
            // offen ist: Die neu gesetzte Zeichnung höbe Auswahl und Liste auf, etwa wenn der Pencil über der Liste
            // weggehoben wird oder einen Eintrag länger drückt
            if self.toolBusy || (self.redrawWaitsForPencil && (self.pencilNear || self.canvas.isShowingSelectionPanel)) {
                self.redrawInkSoon(waitForPencil: self.redrawWaitsForPencil)
                return
            }
            self.redrawInkNow()
        }
        redrawWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: work)
    }

    /// Nach dem Zurücknehmen eines ∞ (infinitySettled) einmal die Tinte neu aufbauen: Im Simulator mit iOS 27 blieb die
    /// Seite danach manchmal leer (in 180 nur beim ersten ∞ nach dem Booten des Simulators), bis Drehen die Zeichnung
    /// neu setzte; ein Lasso mit dem Finger und Antippen halfen nicht (28.11.). Ob dieses Neuzeichnen allein reicht,
    /// war am 28.11. noch ungeprüft: Drehen baut die Tinte ebenso mit redrawInkNow neu auf, ändert aber auch Maßstab
    /// und Größe. Wie nach dem Radieren frühestens nach 0,5 s und erst, wenn kein Werkzeug arbeitet, der Pencil nicht
    /// schwebt und keine Liste einer Auswahl offen ist; dazu erst, wenn auch kein Lasso arbeitet (auch kein Ziehen der
    /// Auswahl, das PencilKit nicht als Werkzeug meldet). Ist seither ein neuer Weg des Lassos fertig, entfällt es: Das
    /// Neuzeichnen höbe dessen Auswahl auf (setDrawing); bliebe die Seite dann leer, hülfe Drehen oder ein Tab-Wechsel.
    /// Eine Auswahl ohne neuen Weg (Einsetzen an einer leeren Stelle), die entsteht, während es wartet, hebt es
    /// trotzdem auf. Es entfällt auch, wenn die Leinwand verlassen oder verdeckt ist (reattach setzt die Zeichnung
    /// ohnehin neu) oder schon ein anderes Neuzeichnen ansteht (redrawInkSoon, etwa nach dem Drehen)
    private func redrawAfterInfinity(path: Int) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self, !self.left, !self.detached else { return }
            guard self.lassoPaths == path, self.redrawWork == nil else {
                #if DEBUG
                NSLog("Asks-Debug: ∞: kein Neuzeichnen, %@",
                      self.lassoPaths == path ? "ein anderes steht an" : "neuer Weg des Lassos")
                #endif
                return
            }
            if self.toolBusy || self.pencilNear || self.canvas.isShowingSelectionPanel || self.lassoTracker.isTracking
                || Date().timeIntervalSince(self.lastLassoEnd) < 0.5 {
                self.redrawAfterInfinity(path: path)
            } else {
                #if DEBUG
                NSLog("Asks-Debug: ∞: Tinte neu aufbauen, %ld Striche", self.canvas.drawing.strokes.count)
                #endif
                self.redrawInkNow()
            }
        }
    }

    /// Baut die Tinte sofort neu auf; ein noch ausstehendes Neuzeichnen von redrawInkSoon entfällt damit (das nach
    /// einem ∞ nicht, siehe redrawAfterInfinity)
    private func redrawInkNow() {
        redrawWork?.cancel()
        redrawWork = nil
        redrawWaitsForPencil = false
        let drawing = canvas.drawing
        setDrawing(PKDrawing())
        setDrawing(drawing)
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        detach()
    }

    /// Endgültig verlassen (Tab-Wechsel oder Editor zu): Erscheint die Ansicht doch noch einmal, bleibt sie abgemeldet
    private var left = false
    /// Schon einmal erschienen (danach nur noch nach dem Verschwinden, etwa unter einem Vollbild)
    private var appeared = false

    /// Der Tab wechselt oder schließt: wie das Verschwinden der Ansicht (speichern, abgleichen, abmelden), aber sofort,
    /// bevor die nächste Leinwand öffnet. Ihr späteres Verschwinden ändert dann nichts mehr
    func leave() {
        left = true
        // Fotos, für die er noch keine Stelle gewählt hat: in Mathias' App ans Ende, in Walters fallen sie weg
        photoPlacementInterrupted()
        detach()
        // Die Seitenübersicht gehört jetzt zum nächsten Tab (ihr Rückruf hielte sonst diese Leinwand fest)
        onPagesChanged = nil
        // Gelesener Text und Treffer gehören zu diesem Dokument
        finder.close()
    }

    /// Ist ein Strich unterwegs oder eben abgesetzt (PencilKit übernimmt ihn erst kurz danach in die Zeichnung)?
    /// Dann wartet ein Tab-Wechsel, sonst ginge der Strich verloren
    var isSettling: Bool { toolBusy }

    /// Sichtbare Stelle in Seitenpunkten (linker oberer Rand unter der Leiste) und Zoom; dort öffnet der Tab wieder
    var viewport: Viewport? {
        guard k > 0 else { return nil }
        let s = k * canvas.zoomScale
        return Viewport(x: canvas.contentOffset.x / s, y: (canvas.contentOffset.y + canvas.contentInset.top) / s,
                        zoom: canvas.zoomScale)
    }

    /// Wo die Leinwand beim Öffnen steht: oben, oder zurück in einem Tab an seiner letzten Stelle
    private func startOffset(top: CGFloat) -> CGPoint {
        guard let start else { return CGPoint(x: 0, y: -top) }
        let s = k * canvas.zoomScale
        let maxX = max(canvas.contentSize.width - canvas.bounds.width, 0)
        let maxY = max(canvas.contentSize.height + canvas.contentInset.bottom - canvas.bounds.height, -top)
        return CGPoint(x: min(max(start.x * s, 0), maxX), y: min(max(start.y * s - top, -top), maxY))
    }

    private func detach() {
        guard !detached else { return }
        detached = true
        // Ask per Sprache: Feld zu, Mikrofon aus (was schon gewählt ist, geht trotzdem hinaus)
        endVoice()
        syncTimer?.invalidate()
        syncTimer = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        pointerFlush?.cancel()
        // Verschwindet die Fläche, während der Pencil schwebt, kommt das Ende des Schwebens vielleicht nie an
        pencilHovering = false
        roll.reset()
        busyRetry?.cancel()
        busyRetry = nil
        applyPending()
        saveNow()
        // Solange die Leinwand noch im Fenster ist: Ihre Schritte aus dem gemeinsamen Rückgängig-Stapel nehmen, sonst
        // träfe Rückgängig in der nächsten Leinwand diese hier (und die App-eigenen Radier-Schritte eine schon
        // freigegebene)
        canvas.undoManager?.removeAllActions()
        persistSyncStateNow()
        if sync.openController === self { sync.openController = nil }
        cancelLinkHold()
        cancelLinkPresentation()
        // Das Lesen der Links fängt beim Wiederkommen neu an (dann mit dem dann aktuellen PDF)
        linkScan?.cancel()
        linkScan = nil
        // Karte mit der Antwort und Vorschau eines Links (am iPhone vielleicht über der Karte): von unten her schließen,
        // das nimmt alles darüber mit
        let base: UIViewController? = answerCard ?? linkPreview
        if let base { Self.dismissStack(from: base, animated: false) }
        let sync = self.sync, id = doc.id
        Task { await sync.syncClosed(id) }
    }

    /// Wieder sichtbar, nachdem die Ansicht verschwunden war: Inzwischen kamen fremde Änderungen in die Datei
    /// statt auf die Leinwand. Also wieder als offene Leinwand anmelden und die Zeichnung neu laden.
    private func reattach() {
        detached = false
        sync.openController = self
        guard k > 0 else { return }
        // Aktuelle Metadaten (die beim Öffnen übergebenen sind veraltet, etwa die Layout-Version)
        let current = store.documents.first { $0.id == doc.id } ?? doc
        if doc.kind == .pdf {
            pdf = CGPDFDocument(store.pdfURL(doc.id) as CFURL) ?? pdf
        } else {
            pageCount = max(current.pageCount, 1)
        }
        pending = RemoteChanges()
        setDrawing(store.loadDrawing(current).transformed(using: CGAffineTransform(scaleX: k, y: k)))
        canvas.undoManager?.removeAllActions()
        rebuildPages()
        growIfNeeded()
        adoptRemotePageTarget()
        localChanged = true
        warmUpIDs()
    }

    // MARK: Sync: eigene Striche gleich nach dem Absetzen schicken, fremde holen, sobald der Server sie meldet

    private var syncTimer: Timer?
    private var syncTask: Task<Void, Never>?
    /// Noch einmal holen, sobald der laufende Abgleich fertig ist
    private var fetchAgain = false
    /// Höchste Änderungsnummer, die der Server per Hinweis gemeldet hat
    private var remoteSeqHint = 0
    /// Beginn des letzten erfolgreichen Abgleichs: So aktuell ist hier der Stand des Servers
    private var lastFetch = Date.distantPast
    private var localChanged = true
    private var usingTool = false {
        didSet { if usingTool, !oldValue { toolUses += 1 } }
    }
    /// Wie oft ein Werkzeug zu arbeiten begann (PencilKits Stift und Lasso, der Radierer der App, auch ein kurzes
    /// Antippen mit dem Radierer): Ein ∞ nimmt sein Mitziehen nur zurück, wenn seither keins begann (undoInfinityMove)
    private var toolUses = 0
    /// Wann der Stift zuletzt abgesetzt wurde. PencilKit übernimmt den fertigen Strich erst kurz
    /// nach `canvasViewDidEndUsingTool` in die Zeichnung; wer in diesem Moment die Zeichnung
    /// ersetzt (fremde Striche einfügen), verliert den gerade geschriebenen Strich.
    private var lastToolEnd = Date.distantPast
    private var toolBusy: Bool { usingTool || Date().timeIntervalSince(lastToolEnd) < 0.5 }
    /// Wie `lastToolEnd`, aber nur für PencilKits eigene Striche (nicht den Radierer der App)
    private var lastInkEnd = Date.distantPast
    /// Ist ein eben geschriebener Strich womöglich noch nicht in der Zeichnung?
    private var inkSettling: Bool { Date().timeIntervalSince(lastInkEnd) < 0.5 }
    /// Schwebt der Pencil gerade über der Fläche (eigene Schwebe-Geste der App)?
    private var pencilHovering = false
    /// Schwebt er über der Liste einer Lasso-Auswahl (sie liegt neben der Fläche, siehe panelHover)?
    private var panelHovered = false
    /// Wann er zuletzt aufgehört hat zu schweben: aufgesetzt, weggehoben oder zur Leiste gewandert
    private var lastHoverEnd = Date.distantPast
    /// Schwebt der Pencil, oder schwebte er eben noch? Die kurze Nachfrist deckt den Moment zwischen dem Ende des
    /// Schwebens und dem Aufsetzen ab, in dem der neue Strich noch nicht gemeldet ist, und PencilKits Aufräumen danach
    private var pencilNear: Bool { pencilHovering || panelHovered || Date().timeIntervalSince(lastHoverEnd) < 0.25 }
    /// Zählt im Schweben, ob der Pencil Pro zweimal hin und her gedreht wird (dann zum Lasso)
    private var roll = PencilRoll()
    private var pendingWork: DispatchWorkItem?
    private var pending = RemoteChanges()
    /// Seitenzahl, die ein anderes Gerät nach Löschen oder Einfügen gemeldet hat (nur Notizbücher)
    private var remotePageTarget: Int?
    private var remoteTargetSince: Date?
    /// Stand vor der letzten Seitenänderung in der Übersicht
    private var pageUndo: PageUndo?
    /// Seiten werden gerade gelöscht oder eingefügt: so lange kein Abgleich der Striche
    private var restructuring = false
    /// Die Ansicht ist verschwunden (Dokument geschlossen)
    private var detached = false
    /// Nach Seitenänderungen in einem PDF: Die verschobenen Striche warten, bis das neue PDF am Server ist
    private var pdfHoldUntil: Date?
    private var nextHoldRetry = Date.distantPast
    /// Ein anderes Gerät hat Seiten geändert: Seine verschobenen Striche warten auf den neuen Seitenstand
    private var structureSyncSince: Date?
    /// IDs aller Striche werden im Hintergrund vorberechnet
    private var idWarmup: Task<Void, Never>?
    private var warmups = 0
    private var persistWork: DispatchWorkItem?

    /// Für den Abgleich in Paketen: Es gibt Neues, das zuerst hinaus soll
    var hasUnsyncedLocalChanges: Bool { localChanged }
    var isRestructuring: Bool { restructuring }

    /// Das Dokument kam zurück, nachdem es anderswo gelöscht war: alle Striche noch einmal hinauf (welche das sind,
    /// weiß der Abgleich)
    func resendAll() {
        localChanged = true
        syncCycle()
    }

    /// Leinwand- in Seitenpunkte
    private var toPage: CGAffineTransform { CGAffineTransform(scaleX: 1 / k, y: 1 / k) }

    private func pageDrawing() -> PKDrawing {
        canvas.drawing.transformed(using: toPage)
    }

    private var canSync: Bool {
        sync.isConfigured && k > 0 && !restructuring && !detached && UIApplication.shared.applicationState == .active
    }

    /// Takt alle 3 Sekunden: holt auch, falls ein Hinweis des Servers verloren ging, und versucht Fehlgeschlagenes
    /// noch einmal. Lief eben erst ein Abgleich (der holt immer mit) und steht die Live-Verbindung (sie meldet
    /// Neues sofort), ist diese Runde überflüssig (spart Anfragen)
    private func syncTick() {
        if socket != nil, !localChanged, remoteSeqHint <= sync.knownSeq(doc.id),
           Date().timeIntervalSince(lastFetch) < 2.5 { return }
        syncCycle()
    }

    /// Gleicht ab: schickt eigene Änderungen und holt fremde. Läuft schon ein Abgleich, folgt gleich danach noch einer.
    private func syncCycle() {
        guard canSync else { return }
        if syncTask != nil {
            fetchAgain = true
            return
        }
        syncTask = Task { [weak self] in
            await self?.syncLoop()
            self?.syncTask = nil
        }
    }

    private func syncLoop() async {
        var again = true
        while again, canSync {
            // Große Dokumente: erst wenn alle IDs bekannt sind (nach dem Öffnen oder Drehen), sonst hielte
            // das Hashen die App an
            for _ in 0..<3 {
                guard let warmup = idWarmup else { break }
                await warmup.value
            }
            guard canSync else { return }
            // Gleicht gerade die eben geschlossene Fassung dieses Dokuments ab (schnell zu seinem Tab
            // zurückgewechselt): gleich danach, ohne vorher umsonst den Stand der Leinwand zu erfassen
            if sync.isBusy(doc.id) {
                retryWhenFree()
                return
            }
            fetchAgain = false
            let holding = holdingStrokes
            if holding, Date() > nextHoldRetry {
                // Das neue PDF muss zuerst hinauf, bis dahin warten die verschobenen Striche
                nextHoldRetry = Date().addingTimeInterval(6)
                let sync = self.sync
                Task { [weak self] in
                    await sync.syncLibrary()
                    self?.syncCycle()
                }
            }
            let snapshot = localChanged && !holding ? strokeSnapshot() : nil
            if snapshot != nil { localChanged = false }
            let hint = remoteSeqHint
            let started = Date()
            let ok = await sync.syncStrokes(doc.id, snapshot: snapshot)
            guard ok else {
                // Nächster Versuch mit dem Takt (alle 3 Sekunden), nicht sofort; nur wenn ein anderer Abgleich
                // dieses Dokuments im Weg war, gleich nach ihm
                if snapshot != nil { localChanged = true }
                if sync.isBusy(doc.id) { retryWhenFree() }
                return
            }
            // Eine Seitenänderung hat begonnen und das Hochladen in Paketen unterbrochen: Der Rest geht danach
            // hinaus (auch wenn sie abgebrochen wird)
            if snapshot != nil, restructuring { localChanged = true }
            lastFetch = started
            let known = sync.knownSeq(doc.id)
            // Kam während der Anfrage kein neuer Hinweis, ist der alte erledigt (auch nach einem Neustart des Servers)
            if remoteSeqHint == hint { remoteSeqHint = min(remoteSeqHint, known) }
            schedulePersist()
            again = fetchAgain || (localChanged && !holdingStrokes) || remoteSeqHint > known
        }
    }

    /// Wartender Versuch, sobald der andere Abgleich dieses Dokuments fertig ist; höchstens einer, egal wie oft
    /// Takt, Striche oder Hinweise des Servers inzwischen abgleichen wollen
    private var busyRetry: DispatchWorkItem?
    private func retryWhenFree() {
        guard busyRetry == nil else { return }
        let work = DispatchWorkItem { [weak self] in
            self?.busyRetry = nil
            self?.syncCycle()
        }
        busyRetry = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
    }

    private var holdingStrokes: Bool {
        guard let until = pdfHoldUntil else { return false }
        if Date() < until, sync.pdfUploadPending.contains(doc.id) { return true }
        pdfHoldUntil = nil
        return false
    }

    /// Stand der Leinwand für den Abgleich. Fremde Änderungen, die noch auf die Leinwand warten (der Stift
    /// schreibt gerade), zählen schon mit: Sonst hielte der Abgleich sie für hier gelöscht.
    private func strokeSnapshot() -> StrokeSnapshot {
        let start = CACurrentMediaTime()
        var snapshot = StrokeSnapshot(canvas.drawing.strokes, toPage: toPage, pruning: .canvas,
                                      aliases: sync.aliases(doc.id))
        if !pending.isEmpty {
            snapshot.alsoPresent = Set(pending.added.map { $0.id })
            snapshot.alsoGone = pending.removed
        }
        Log.sync.info("Stand der Leinwand: \(snapshot.strokes.count) Striche in \(CanvasController.ms(since: start)) ms")
        return snapshot
    }

    nonisolated static func ms(since start: CFTimeInterval) -> Int { Int((CACurrentMediaTime() - start) * 1000) }

    /// IDs aller Striche im Hintergrund vorberechnen (nach dem Laden oder Drehen), damit kein Abgleich die App
    /// anhält, weil er Zehntausende Striche hashen müsste
    /// - Parameter done: bekommt danach die IDs der Striche von jetzt (aus dem Speicher, ohne neu zu hashen)
    private func warmUpIDs(then done: (([String]) -> Void)? = nil) {
        warmups += 1
        let number = warmups
        let strokes = canvas.drawing.strokes, toPage = self.toPage
        let start = CACurrentMediaTime()
        idWarmup = Task { [weak self] in
            await StrokeIDCache.shared.prewarm(strokes, toPage: toPage)
            Log.sync.info("IDs vorberechnet: \(strokes.count) Striche in \(CanvasController.ms(since: start)) ms")
            guard let self, self.warmups == number else { return }
            self.idWarmup = nil
            // Ohne Aufräumen: Ist die Leinwand inzwischen zu, gehört der Speicher vielleicht schon einer anderen
            done?(StrokeIDCache.shared.ids(for: strokes, toPage: toPage, pruning: .never,
                                           aliases: self.sync.aliases(self.doc.id)))
            self.applyPendingWhenIdle()
            self.syncCycle()
        }
    }

    /// Gleich nach einem Strich abgleichen; die kurze Pause fasst Änderungen eines Augenblicks zusammen
    private var syncSoonWork: DispatchWorkItem?
    private func syncSoon() {
        syncSoonWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.syncCycle() }
        syncSoonWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.03, execute: work)
    }

    /// Sync-Stand bald sichern (fasst viele Abgleiche zu einem Schreiben zusammen)
    private func schedulePersist() {
        persistWork?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.persistSyncStateNow() }
        persistWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5, execute: work)
    }

    /// Sichert den Sync-Stand, wenn die gespeicherte Zeichnung alles enthält, was er als vorhanden kennt:
    /// Alle gelieferten fremden Änderungen sind eingefügt, und nichts ist ungespeichert. Sonst später
    /// (das nächste Speichern oder Einfügen plant es neu).
    private func persistSyncStateNow() {
        persistWork?.cancel()
        persistWork = nil
        // Eine geschlossene Leinwand, deren Abgleich noch lief, sichert nichts mehr, sobald das Dokument wieder
        // (in einer neuen Leinwand) offen ist: Deren Fremdes ist dann vielleicht noch nicht gespeichert
        guard pending.isEmpty, !dirty, !remoteUnsaved, k > 0,
              sync.openController == nil || sync.openController === self else { return }
        sync.persistState(doc.id)
    }

    // MARK: Live-Teilen

    private var socket: URLSessionWebSocketTask?
    /// Auf der neuen Verbindung kam noch nichts an
    private var socketFresh = false
    private var shared = false
    private var guests = 0
    private var lastViewSent = Date.distantPast

    private func connectLive() {
        guard socket == nil, syncTimer != nil, let req = sync.webSocketRequest(doc.id) else { return }
        let task = URLSession.shared.webSocketTask(with: req)
        socket = task
        socketFresh = true
        task.resume()
        receive(task)
        sendView(force: true)
    }

    private func receive(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            DispatchQueue.main.async {
                guard let self, self.socket === task else { return }
                switch result {
                case .success(let message):
                    // Verbindung steht: Was geschrieben wurde, solange sie fehlte, gleich holen (Hinweise ab jetzt)
                    if self.socketFresh {
                        self.socketFresh = false
                        self.syncCycle()
                        // Ebenso die Fragen an Claude (Antworten, die ohne Verbindung kamen) und die Lücken
                        self.sync.asks.refresh(self.doc.id)
                        self.refreshGaps()
                        // und der Countdown für die offenen Fragen (Prognosen, die ohne Verbindung kamen)
                        self.sync.countdown.refresh(force: true)
                    }
                    if case .string(let text) = message { self.handleLive(text) }
                    self.receive(task)
                case .failure:
                    self.socket = nil
                    DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.connectLive() }
                }
            }
        }
    }

    private func handleLive(_ text: String) {
        guard let obj = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
              let type = obj["type"] as? String else { return }
        switch type {
        case "changes":
            // Ein neuerer Server meldet die Änderungsnummer: das eigene Echo und schon Geholtes übergehen
            if let seq = (obj["seq"] as? NSNumber)?.intValue {
                remoteSeqHint = max(remoteSeqHint, seq)
                guard seq > sync.knownSeq(doc.id) else { return }
                // Der laufende Abgleich sieht den Hinweis und holt gleich danach
                if syncTask != nil { return }
            }
            syncCycle()
        case "pointer":
            guard let id = obj["id"] as? String, let author = obj["from"] as? String,
                  let pts = obj["pts"] as? [[Double]] else { return }
            let points = pts.compactMap { $0.count >= 2 ? CGPoint(x: $0[0], y: $0[1]) : nil }
            let color = PointerOverlay.color(hex: obj["color"] as? String) ?? PointerOverlay.fallbackColor
            canvas.bringSubviewToFront(pointerOverlay)
            pointerOverlay.add(id: id, author: author, points: points, end: obj["end"] as? Bool ?? false, color: color)
        case "pages":
            // Ein anderes Gerät hat Seiten gelöscht oder eingefügt: neue Seitenzahl bzw. neues PDF holen. Gilt
            // dieser Seitenstand hier schon (etwa das Echo der eigenen Seitenänderung), ist nichts zu tun
            let local = store.documents.first { $0.id == doc.id }
            if let pages = (obj["pagesVersion"] as? NSNumber)?.intValue, pages <= local?.pagesVersion ?? 0,
               let pdfVersion = (obj["pdfVersion"] as? NSNumber)?.intValue, pdfVersion <= local?.pdfVersion ?? 0 {
                return
            }
            // Bei PDFs die verschobenen Striche erst einfügen, wenn auch das neue PDF da ist (sonst lägen sie kurz
            // auf den falschen Seiten). Im Notizbuch passen sie auch vorher.
            if doc.kind == .pdf { structureSyncSince = Date() }
            let sync = self.sync
            Task { [weak self] in
                await sync.syncLibrary()
                self?.structureSyncSince = nil
                self?.applyPendingWhenIdle()
            }
        case "asks":
            // Fragen an Claude haben sich geändert (neue Antwort, gelöscht, verschoben): Liste holen
            sync.asks.hint(doc.id, v: (obj["v"] as? NSNumber)?.intValue)
            // Auch der Countdown (etwa eine Frage gelöscht, an der Claude noch arbeitete)
            sync.countdown.refresh(force: true)
        case "prognose":
            // Der Mac hat neu geschätzt, wann die offenen Fragen fertig sind, oder er ist gekommen oder gegangen
            // (Countdown in der eigenen Zeile, Wunsch 19.12.); der Hinweis kommt in jedem offenen Dokument
            sync.countdown.refresh(force: true)
        case "luecken":
            // Lücken oder Aufträge dafür haben sich geändert (der Mac hat gesetzt, ein anderes Gerät schickte einen Auftrag)
            if let v = (obj["v"] as? NSNumber)?.intValue, let known = gapState?.v, v <= known { return }
            refreshGaps()
        case "presence":
            guests = obj["guests"] as? Int ?? 0
            onGuests(shared || guests > 0 ? guests : nil)
        default:
            break
        }
    }

    /// Teilt mit, welcher Bereich gerade zu sehen ist; Gäste mit „Folgen“ scrollen mit
    private func sendView(force: Bool = false) {
        guard let socket, k > 0, force || Date().timeIntervalSince(lastViewSent) > 0.3 else { return }
        lastViewSent = Date()
        let s = k * canvas.zoomScale
        let y0 = (canvas.contentOffset.y + canvas.contentInset.top) / s
        let y1 = (canvas.contentOffset.y + canvas.bounds.height) / s
        let text = "{\"type\":\"view\",\"y0\":\(Double(y0)),\"y1\":\(Double(y1))}"
        socket.send(.string(text)) { _ in }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        sendView()
        if finder.isOpen { finder.overlay.visibleChanged(visiblePageRect()) }
    }

    // Die Liste einer Lasso-Auswahl steht fest im Fenster; scrollt oder zoomt die Seite, passt sie nicht mehr zur
    // Auswahl. Am iPad schließt ein Finger sie nicht schon beim Aufsetzen (Handballen, siehe InkCanvasView)

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        if scrollView === canvas { canvas.dismissSelectionMenu("Scrollen") }
    }

    func scrollViewWillBeginZooming(_ scrollView: UIScrollView, with view: UIView?) {
        if scrollView === canvas { canvas.dismissSelectionMenu("Zoomen") }
    }

    /// Tippen auf die Statusleiste (iPhone) scrollt nach oben, ohne Berührung im Fenster
    func scrollViewShouldScrollToTop(_ scrollView: UIScrollView) -> Bool {
        if scrollView === canvas { canvas.dismissSelectionMenu("nach oben") }
        return true
    }

    func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) {
        // Die Endlage auch dann an Gäste, wenn das letzte Scrollen in die Drosselung fiel
        sendView(force: true)
    }

    func startLiveSharing() {
        guard sync.isConfigured else {
            onFlash("Set up the server first (gear icon in the library)")
            return
        }
        onFlash("Creating link …")
        Task { [weak self] in
            guard let self else { return }
            do {
                let url = try await self.sync.shareLink(self.doc.id)
                self.shared = true
                self.onGuests(self.guests)
                self.connectLive()
                self.syncCycle()
                UIPasteboard.general.url = url
                self.onFlash("Link copied")
                let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = self.view
                sheet.popoverPresentationController?.sourceRect = CGRect(x: self.view.bounds.midX, y: 60, width: 1, height: 1)
                self.presentOnTop(sheet)
            } catch {
                self.onFlash("Sharing failed: \(error.localizedDescription)")
            }
        }
    }

    func stopLiveSharing() {
        Task { [weak self] in
            guard let self else { return }
            do {
                try await self.sync.stopSharing(self.doc.id)
                self.shared = false
                self.onGuests(nil)
                self.onFlash("Sharing stopped, the link no longer works")
            } catch {
                self.onFlash("Stopping failed: \(error.localizedDescription)")
            }
        }
    }

    /// Entfernte Änderungen; während der Pencil schreibt, warten sie, bis er absetzt
    func enqueue(_ changes: RemoteChanges) {
        pending.merge(changes)
        applyPendingWhenIdle()
    }

    /// Fremde Striche erst einfügen, wenn der Stift eine halbe Sekunde ruht (und neue Seiten schon da sind)
    private func applyPendingWhenIdle() {
        pendingWork?.cancel()
        guard !pending.isEmpty else { return }
        let waitForPages = structureSyncSince.map { Date().timeIntervalSince($0) < 15 } ?? false
        guard toolBusy || waitForPages || idWarmup != nil else {
            applyPending()
            return
        }
        let work = DispatchWorkItem { [weak self] in self?.applyPendingWhenIdle() }
        pendingWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
    }

    /// Fügt die fremden Änderungen ein. Nur die neuen Striche kommen dazu; die übrigen bleiben, wie sie sind,
    /// sodass PencilKit nicht alles neu zeichnen muss. Gespeichert wird im Hintergrund.
    private func applyPending() {
        guard !pending.isEmpty, k > 0 else { return }
        let start = CACurrentMediaTime()
        let changes = pending
        pending = RemoteChanges()
        // Für ein ∞, über das noch nicht entschieden ist: der Stand vor den fremden Änderungen (wie lassoBegan). Was
        // ein anderes Gerät oder der Browser inzwischen verschiebt, geht so nicht auf sein Konto
        for path in infinitiesWaiting where infinityNext[path] == nil {
            infinityNext[path] = (drawing: canvas.drawing, k: k)
        }
        // Aliase für Striche aus dem Browser (siehe StrokeCodec.apply): gleich im Sync-Stand, auch wenn sich nichts
        // einfügt
        var rekeyed = false
        let applied = sync.withAliases(doc.id) { aliases in
            StrokeCodec.apply(changes, to: canvas.drawing, scale: k, pruning: .canvas, aliases: &aliases,
                              rekeyed: &rekeyed)
        }
        // Ein geholter Strich war schon da und gilt nun unter der ID des Servers: Der nächste Abgleich erfasst die
        // Leinwand neu und löscht so die Fassung unter der alten ID am Server. Schließt die Leinwand vorher, holt das
        // der Abgleich der Datei nach (vermerkt im Sync-Stand)
        if rekeyed {
            localChanged = true
            sync.noteRekeyed(doc.id)
            syncSoon()
        }
        guard let result = applied else { return }
        setDrawing(result.drawing)
        // Auf einer leeren Leinwand zeigt PencilKit den ersten Strich von außen sonst nicht an
        if result.wasEmpty { redrawInkSoon() }
        // Alte Rückgängig-Schritte würden fremde Striche wieder entfernen
        canvas.undoManager?.removeAllActions()
        // Solange noch Striche kommen (nach einer Seitenänderung anderswo in vielen Paketen), gilt die gemeldete
        // Seitenzahl weiter: Die alten Fassungen verschwinden erst mit dem letzten Paket
        if remotePageTarget != nil { remoteTargetSince = Date() }
        fitToRemotePageCount()
        growIfNeeded()
        // Gespeichert wird gleich, mit allem, was dann auf der Leinwand ist (kommen viele fremde Striche
        // nacheinander, höchstens einmal pro Sekunde). So lange bleibt der Sync-Stand ungesichert.
        remoteUnsaved = true
        if remoteSave == nil {
            let work = DispatchWorkItem { [weak self] in self?.saveNow() }
            remoteSave = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: work)
        }
        onPagesChanged?()
        Log.sync.info("Eingefügt: +\(changes.added.count) −\(changes.removed.count) in \(CanvasController.ms(since: start)) ms")
    }

    private func setDrawing(_ drawing: PKDrawing) {
        // Eine neue Zeichnung hebt PencilKits Auswahl auf: ihr Menü mit allen Einträgen nicht offen lassen (nur ein
        // Blick, wenn keins offen ist)
        canvas.dismissSelectionMenu()
        settingDrawing = true
        canvas.drawing = drawing
        settingDrawing = false
        rebaseLassoDrawing()
        // Ist noch etwas ungespeichert (etwa beim Neuzeichnen kurz nach dem Radieren), bleibt der Vergleichsstand
        // der zuletzt gespeicherte: Das nächste Speichern sieht dann den Unterschied und schreibt
        guard !dirty else { return }
        baseline = canvas.drawing
        toolUsedSinceSave = false
    }

    // MARK: Werkzeuge

    func apply(color: UIColor, width: CGFloat, fine: Bool = false, eraserRadius: CGFloat = 8, mode: ToolMode,
               viewOnly: Bool = false) {
        // Radierer wird abgewählt, während der Pencil weg ist (etwa mit dem Finger über die Leiste): das Neuzeichnen
        // nach dem Radieren gleich erledigen. Nach dem Doppeltippen schwebt er meist noch; dann wartet es, bis er weg
        // ist (siehe redrawInkSoon)
        if erasing, mode != .eraser, !usingTool, !inkSettling, !pencilNear, redrawWork != nil { redrawInkNow() }
        // Ein anderes Werkzeug (Leiste, Pencil), während er die Stelle für den Text von Fotos wählt: Er will doch
        // schreiben, Fotos von Zetteln fallen weg, Fotos aus einem Vortrag gehen ans Ende
        if photoPlacement != nil {
            let before: ToolMode = erasing ? .eraser : lasso ? .lasso : pointing ? .pointer : .pen
            if mode != before || viewOnly != self.viewOnly { photoPlacementInterrupted(apply: false) }
        }
        self.viewOnly = viewOnly
        if viewOnly { endVoice() }
        inkColor = color
        inkWidth = width
        inkFine = fine
        if eraserRadius != self.eraserRadius {
            self.eraserRadius = eraserRadius
            sizeEraserCursor()
        }
        erasing = mode == .eraser
        lasso = mode == .lasso
        pointing = mode == .pointer
        applyTool()
        // In „Nur sehen“ keine Knöpfe an den Lücken
        reloadGapMarks()
    }

    /// Der Stift für Farbe und Dicke (siehe makeInkingTool)
    private func inkingTool() -> PKInkingTool {
        Self.makeInkingTool(fine: inkFine, color: inkColor, width: inkWidth, k: k)
    }

    /// Die Breite gilt in Seitenpunkten und wächst mit der Leinwand. Die dünnste Stufe zeichnet der Feinstift
    /// (.monoline): fest breit, ohne Druck, und dünner, als PencilKits Stift (.pen) überhaupt geht (etwa 0,88 Punkte
    /// der Leinwand). Die anderen Stufen zeichnet der Stift mit Druck wie bisher. Den Stift hält PencilKit selbst in
    /// seiner Spanne, den Feinstift nicht (im Simulator blieb dessen Breite auch am iPhone unter der Untergrenze 0,5).
    /// Mathias wollte ihn deutlich dünner (20.11.: 0,45 Seitenpunkte unterschieden sich kaum vom Stift an seiner
    /// Untergrenze), darum geht er hier bewusst unter PencilKits Angabe, aber nie unter `fineMinimum`
    static func makeInkingTool(fine: Bool, color: UIColor, width: CGFloat, k: CGFloat) -> PKInkingTool {
        let scaled = width * max(k, 0.5)
        guard fine else { return PKInkingTool(.pen, color: color, width: scaled) }
        return PKInkingTool(.monoline, color: color, width: max(scaled, fineMinimum))
    }

    /// Dünner wird der Feinstift auf keinem Gerät (Punkte der Leinwand): am iPhone (k 0,52) etwa ein Dreiviertelpixel,
    /// dort also etwas dicker als die eingestellten Seitenpunkte, damit er sichtbar bleibt. Am 13-Zoll-iPad liegt er
    /// darüber (0,25 × 1,34)
    static let fineMinimum: CGFloat = 0.25

    private func applyTool() {
        // Lasso von PencilKit: auswählen, verschieben; Antippen der Auswahl zeigt Ausschneiden, Kopieren,
        // Duplizieren, Löschen; Antippen einer leeren Stelle zeigt Einsetzen. Nicht im Nur-Sehen-Modus: Dort blieben
        // PencilKits Lasso-Gesten aktiv, und eine Auswahl ließe sich verschieben. Der Stift löscht die Auswahl; mit
        // „Bearbeiten“ ist das Lasso wieder da
        if lasso && !viewOnly {
            if !(canvas.tool is PKLassoTool) {
                canvas.tool = PKLassoTool()
                rebaseLassoDrawing()
            }
        } else {
            canvas.tool = inkingTool()
            // Mit dem Lasso geht auch die Auswahl: ihr Menü mit allen Einträgen nicht offen lassen (siehe InkCanvasView)
            canvas.dismissSelectionMenu()
        }
        // Nur-Sehen-Modus (am iPhone Standard): nichts zeichnet, ein Finger scrollt
        canvas.drawingGestureRecognizer.isEnabled = !erasing && !pointing && !viewOnly
        // PencilKits Lasso-Menü (Ausschneiden, Kopieren, Einsetzen …) nur, wenn man bearbeiten darf; siehe InkCanvasView
        canvas.editingAllowed = !viewOnly
        eraserGesture.isEnabled = erasing && !viewOnly
        pointerGesture.isEnabled = pointing && !viewOnly
        lassoTracker.isEnabled = lasso && !viewOnly
        // Aus mitten in einer Verformung: Sie bricht ab (handleSelectionPinch), die Auswahl springt zurück
        selectionPinch.isEnabled = lasso && !viewOnly
        if !lassoTracker.isEnabled {
            // Seine Größe bleibt: Eine danach eingesetzte Kopie zeigt PencilKit im Umriss dieses Lassos
            // (selectionEstimate); zur Auswahl gehört es nicht mehr (unchanged ist dann falsch)
            movedLasso = lassoPath?.bounds ?? movedLasso
            lassoPath = nil
            lassoStart = nil
        }
        if !isPad { canvas.panGestureRecognizer.minimumNumberOfTouches = viewOnly ? 1 : 2 }
        if !erasing { eraserCursor.isHidden = true }
        setPencilKitHover(enabled: !(erasing && !viewOnly))
        if erasing && !viewOnly {
            // Links des PDFs schon lesen, bevor der Radierer auf einem aufsetzt
            loadLinksIfNeeded()
        } else {
            cancelLinkHold()
            cancelLinkPresentation()
        }
        // Text von Fotos: Bis er auf die Stelle getippt hat, zeichnet, radiert und wählt nichts (der Pencil tippt nur)
        let placing = photoPlacement != nil
        if placing {
            canvas.drawingGestureRecognizer.isEnabled = false
            eraserGesture.isEnabled = false
            pointerGesture.isEnabled = false
            lassoTracker.isEnabled = false
            selectionPinch.isEnabled = false
        }
        photoTap.isEnabled = placing
    }

    /// PencilKits eigene Schwebe-Gesten, solange der Radierer sie abgeschaltet hat
    private var pausedPencilKitHover: [UIGestureRecognizer] = []
    /// Die eigene Schwebe-Geste der App (Handballen, Radierer-Kreis); sie bleibt immer an
    private weak var appHover: UIHoverGestureRecognizer?
    /// Läuft die Pause gerade? Nur für das Protokoll
    private var hoverPauseActive = false

    /// Schaltet PencilKits Schweben (die Vorschau unter dem schwebenden Pencil) beim eigenen Radierer ab und beim
    /// Wechsel zurück wieder an. Lief es über das Radieren hinweg weiter, erschien der erste Strich nach dem
    /// Doppeltippen zum Stift erst beim Absetzen; erst Wegheben des Pencils räumte das auf. Beim Radierer bekommt
    /// PencilKit so vom Pencil gar nichts mit, wie wenn er weg wäre, und das Wiedereinschalten beginnt ein frisches
    /// Schweben. Fehlen die Gesten (andere PencilKit-Version), passiert nichts; das Protokoll (Kategorie ink) nennt,
    /// was pausiert wurde
    private func setPencilKitHover(enabled: Bool) {
        if enabled {
            for g in pausedPencilKitHover { g.isEnabled = true }
            pausedPencilKitHover = []
            hoverPauseActive = false
            return
        }
        let before = pausedPencilKitHover.count
        // Bei jedem Aufruf nachsehen: PencilKit könnte eine Geste neu anlegen oder wieder einschalten
        let onCanvas = (canvas.gestureRecognizers ?? []).filter { $0 !== appHover && Self.watchesPencil($0) }
        let pencilKitViews = canvas.subviews.filter {
            $0 !== pagesView && $0 !== pointerOverlay && $0 !== askOverlay && $0 !== notesOverlay && $0 !== finder.overlay
                && $0 !== gapOverlay.bands && $0 !== gapOverlay.controls
        }
        for g in onCanvas + pencilKitViews.flatMap({ Self.pencilWatchers(in: $0) })
        where g.isEnabled && !pausedPencilKitHover.contains(where: { $0 === g }) {
            g.isEnabled = false
            pausedPencilKitHover.append(g)
        }
        guard !hoverPauseActive || pausedPencilKitHover.count != before else { return }
        hoverPauseActive = true
        let names = pausedPencilKitHover.map { g in
            "\(type(of: g))@\(g.view.map { String(describing: type(of: $0)) } ?? "-")"
        }
        let list = names.isEmpty ? "keine" : names.joined(separator: ", ")
        Log.ink.info("Radierer: PencilKit-Gesten pausiert: \(list, privacy: .public)")
    }

    /// PencilKits Schwebe-Gesten und sein Beobachter, der dem Schweben jede Pencil-Berührung meldet (er nimmt selbst
    /// nie eine an, Abschalten bricht also nichts ab)
    private static func watchesPencil(_ g: UIGestureRecognizer) -> Bool {
        g is UIHoverGestureRecognizer || NSStringFromClass(type(of: g)).contains("PencilObserver")
    }

    private static func pencilWatchers(in view: UIView) -> [UIGestureRecognizer] {
        let own = (view.gestureRecognizers ?? []).filter { watchesPencil($0) }
        return own + view.subviews.flatMap { pencilWatchers(in: $0) }
    }

    func undo() {
        toolUsedSinceSave = true
        canvas.undoManager?.undo()
    }

    func redo() {
        toolUsedSinceSave = true
        canvas.undoManager?.redo()
    }

    // MARK: Zeigestift

    @objc private func handlePointer(_ g: PointerGesture) {
        let points = g.takeSamples()
        switch g.state {
        case .began:
            // Am iPhone (Finger) nicht sperren: Ein zweiter Finger soll scrollen können
            if g.isPencil { lockScrolling() }
            startPointerLine()
            addPointer(points, end: false)
        case .changed:
            addPointer(points, end: false)
        case .ended, .cancelled, .failed:
            // Kurzes Antippen (die Geste begann gar nicht erst): ein leuchtender Punkt
            if pointerLine == nil, g.state == .ended, !points.isEmpty { startPointerLine() }
            addPointer(points, end: true)
            pointerLine = nil
            unlockScrollingSoon()
        default:
            break
        }
    }

    private func startPointerLine() {
        pointerCount += 1
        pointerLine = "\(pointerAuthor)-\(pointerCount)"
        pointerUnsent = []
        canvas.bringSubviewToFront(pointerOverlay)
    }

    /// Zeichnet die Punkte und schickt sie höchstens alle 30 ms an die anderen (am Ende sofort)
    private func addPointer(_ points: [CGPoint], end: Bool) {
        guard let id = pointerLine else { return }
        pointerOverlay.add(id: id, author: pointerAuthor, points: points, end: end, color: PointerOverlay.ownColor)
        pointerUnsent += points
        pointerFlush?.cancel()
        pointerFlush = nil
        if end || Date().timeIntervalSince(lastPointerSend) > 0.03 {
            sendPointer(id, end: end)
        } else {
            // Bleibt der Stift stehen, kommen keine neuen Punkte: den Rest trotzdem gleich schicken
            let work = DispatchWorkItem { [weak self] in
                guard let self, self.pointerLine == id else { return }
                self.sendPointer(id, end: false)
            }
            pointerFlush = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.035, execute: work)
        }
    }

    private func sendPointer(_ id: String, end: Bool) {
        guard let socket else { return }
        lastPointerSend = Date()
        let coords = pointerUnsent.map { "[\(Double(($0.x * 10).rounded()) / 10),\(Double(($0.y * 10).rounded()) / 10)]" }
        pointerUnsent = []
        let text = "{\"type\":\"pointer\",\"from\":\"\(pointerAuthor)\",\"id\":\"\(id)\",\"end\":\(end),"
            + "\"color\":\"\(PointerOverlay.ownHex)\",\"pts\":[\(coords.joined(separator: ","))]}"
        socket.send(.string(text)) { _ in }
    }

    // MARK: Radierer

    @objc private func handleErase(_ g: EraserGesture) {
        let p = g.location(in: canvas)
        moveCursor(to: g.location(in: view))
        switch g.state {
        case .began:
            usingTool = true
            toolUsedSinceSave = true
            // Am iPhone (Finger) nicht sperren: Ein zweiter Finger soll scrollen können
            if g.isPencil { lockScrolling() }
            eraseStart = canvas.drawing
            lastErasePoint = nil
            linkPreviewTouch = false
            // Auf einem Link im PDF: erst abwarten, ob der Radierer still bleibt (dann Vorschau statt radieren)
            if !beginLinkHold(at: p, viewPoint: g.location(in: view)) { erase(at: p) }
        case .changed:
            eraseMoved(to: p, viewPoint: g.location(in: view))
        case .ended, .cancelled, .failed:
            // Vor der Vorschau abgehoben: wie ein Antippen radieren. Abgebrochen (zweiter Finger, anderes Werkzeug):
            // nichts
            if linkHold != nil { endLinkHold(erasingTo: g.state == .ended ? p : nil) }
            linkPreviewTouch = false
            if eraseStart == nil, g.state == .ended {
                // Kurzes Antippen mit dem Finger (die Geste begann gar nicht erst): einmal radieren
                toolUses += 1
                toolUsedSinceSave = true
                eraseStart = canvas.drawing
                lastErasePoint = nil
                erase(at: p)
            }
            usingTool = false
            lastToolEnd = Date()
            defer { applyPendingWhenIdle() }
            unlockScrollingSoon()
            eraserCursor.isHidden = true
            if let start = eraseStart, start.strokes.count != canvas.drawing.strokes.count {
                canvas.undoManager?.registerUndo(withTarget: self) { $0.replaceDrawingUndoably(with: start) }
                // PencilKit lässt beim Entfernen manchmal einen feinen Rest des Strichs stehen: neu zeichnen, sobald
                // der Pencil nicht mehr schwebt (siehe redrawInkSoon). Brach der Wechsel zum Stift die Geste ab
                // (Pencil noch auf dem Glas), gleich
                if erasing || inkSettling || pencilNear { redrawInkSoon(waitForPencil: true) } else { redrawInkNow() }
            }
            eraseStart = nil
            lastErasePoint = nil
        default:
            break
        }
    }

    /// Setzt eine Zeichnung und merkt sich die aktuelle für Wiederholen bzw. Rückgängig
    private func replaceDrawingUndoably(with drawing: PKDrawing) {
        let current = canvas.drawing
        canvas.undoManager?.registerUndo(withTarget: self) { $0.replaceDrawingUndoably(with: current) }
        canvas.drawing = drawing
    }

    /// Entfernt auf einmal alles, was Claude als Tinte ins Dokument geschrieben hat (ClaudeInk, Wunsch 9.12.: „bitte
    /// lösch deine Kommentare wieder raus“); seine eigenen Striche bleiben. Rückgängig holt es zurück, der Abgleich
    /// entfernt es auch am Server und auf den anderen Geräten. Gibt die Zahl der entfernten Striche zurück
    @discardableResult
    func removeClaudeInk() -> Int {
        guard !viewOnly, k > 0, !toolBusy else { return 0 }
        // Was gerade noch ankommt, zuerst einfügen: Sonst bliebe Tinte stehen, die Claude eben erst geschickt hat (nicht,
        // solange die IDs beim Öffnen noch berechnet werden; dann wartet es wie sonst)
        if idWarmup == nil { applyPending() }
        let strokes = canvas.drawing.strokes
        let kept = strokes.filter { !ClaudeInk.isClaude($0) }
        let removed = strokes.count - kept.count
        guard removed > 0 else { return 0 }
        toolUsedSinceSave = true
        canvas.dismissSelectionMenu()
        replaceDrawingUndoably(with: PKDrawing(strokes: kept))
        // Wie nach dem Radieren: PencilKit lässt beim Entfernen manchmal einen feinen Rest stehen
        redrawInkSoon(waitForPencil: true)
        Log.ink.info("Claudes Tinte entfernt: \(removed) Striche")
        return removed
    }

    /// Entfernt auf einmal alle Markierungen von Fragen an Claude in diesem Dokument, die Sprechblasen (Wunsch 18.12.:
    /// „einen Knopf … im Menü, der alle Marker, die nach Fragen an Claude im Dokument entstanden sind, löscht“), samt
    /// Antworten und gedruckten Notizen, wie der Mülleimer ihrer Karten. Claudes Tinte bleibt (dafür „Remove Claude's
    /// Notes“), ebenso Fragen, die noch warten oder an denen der Mac arbeitet. Rückgängig holt sie zurück; erst wenn es
    /// das nicht mehr kann, gehen sie am Server und auf den anderen Geräten weg (MarkClearing). Gibt zurück, wie viele
    /// weg sind und wie viele noch warten
    @discardableResult
    func removeClaudeMarks() -> (removed: Int, waiting: Int) {
        guard !viewOnly else { return (0, 0) }
        let ids = sync.asks.clearMarks(doc.id)
        let waiting = sync.asks.asks(doc.id).filter { $0.isVisible && $0.isWaiting }.count
        if !ids.isEmpty {
            registerMarkClearing(MarkClearing(doc: doc.id, ids: ids, store: sync.asks))
            Log.ink.info("Claudes Markierungen weggeräumt: \(ids.count), \(waiting) warten noch")
        }
        return (ids.count, waiting)
    }

    /// Rückgängig für „Remove Claude's Marks“: holt die Markierungen zurück, Wiederholen räumt sie wieder weg. Der Schritt
    /// hält `clearing`: Fällt er ungenutzt aus dem Stapel, löscht dessen deinit die Markierungen endgültig. Ohne Stapel
    /// (keine Leinwand im Fenster) geschieht das gleich. Ziel des Schritts ist `clearing` selbst (nicht die Leinwand):
    /// So nimmt appDidEnterBackground genau ihn aus dem Stapel, und die übrigen Schritte bleiben
    private func registerMarkClearing(_ clearing: MarkClearing) {
        guard let undo = canvas.undoManager else { return }
        markClearings.add(clearing)
        undo.registerUndo(withTarget: clearing) { [weak self, clearing] _ in
            clearing.settled = true
            guard let self else { return }
            self.sync.asks.restoreCleared(self.doc.id, clearing.ids)
            let ids = Set(clearing.ids)
            self.canvas.undoManager?.registerUndo(withTarget: self) { c in
                let again = c.sync.asks.clearMarks(c.doc.id, only: ids)
                guard !again.isEmpty else { return }
                c.registerMarkClearing(MarkClearing(doc: c.doc.id, ids: again, store: c.sync.asks))
            }
        }
        undo.setActionName("Remove Claude's Marks")
    }

    /// `p` in Scroll-Koordinaten; die Zeichnung liegt in Koordinaten ohne Zoom
    private func erase(at p: CGPoint) {
        let z = canvas.zoomScale
        let center = CGPoint(x: p.x / z, y: p.y / z)
        let r = eraserRadius / z
        // Bei schneller Bewegung die Strecke dazwischen mit abtasten
        var samples = [center]
        if let last = lastErasePoint {
            let dist = hypot(center.x - last.x, center.y - last.y)
            let n = Int(dist / r)
            if n > 0 {
                samples = (1...n).map { i in
                    let t = CGFloat(i) / CGFloat(n + 1)
                    return CGPoint(x: last.x + (center.x - last.x) * t, y: last.y + (center.y - last.y) * t)
                } + [center]
            }
        }
        lastErasePoint = center

        var strokes = canvas.drawing.strokes
        let before = strokes.count
        strokes.removeAll { stroke in samples.contains { CanvasController.stroke(stroke, hits: $0, radius: r) } }
        if strokes.count != before {
            canvas.drawing = PKDrawing(strokes: strokes)
        }
    }

    private static func stroke(_ stroke: PKStroke, hits c: CGPoint, radius r: CGFloat) -> Bool {
        let box = CGRect(x: c.x - r, y: c.y - r, width: 2 * r, height: 2 * r)
        guard stroke.renderBounds.intersects(box) else { return false }
        let t = stroke.transform
        let scale = hypot(t.a, t.b)
        for point in stroke.path.interpolatedPoints(by: .distance(max(r / 2, 0.5))) {
            let q = point.location.applying(t)
            if hypot(q.x - c.x, q.y - c.y) <= r + point.size.width * scale / 2 { return true }
        }
        return false
    }

    @objc private func handleHover(_ g: UIHoverGestureRecognizer) {
        switch g.state {
        case .began, .changed:
            pencilHovering = true
            lockScrolling()
            let point = g.location(in: view)
            if erasing && eraseStart == nil { moveCursor(to: point) }
            // Pencil Pro zweimal hin und her gedreht? Andere Pencils (und Maus, Trackpad) melden immer 0
            if #available(iOS 17.5, *) {
                if roll.add(roll: Double(g.rollAngle), time: CACurrentMediaTime(), x: Double(point.x), y: Double(point.y)) {
                    rolled(at: point)
                }
            }
        default:
            if pencilHovering { lastHoverEnd = Date() }
            pencilHovering = false
            roll.reset()
            unlockScrollingSoon()
            if eraseStart == nil { eraserCursor.isHidden = true }
        }
    }

    /// Pencil Pro zweimal hin und her gedreht (Wunsch 25.11.): zum Lasso, vom Lasso zurück zum Stift, mit einem kurzen
    /// Tippen im Pencil. Nicht im Nur-Sehen-Modus: Dort gibt es kein Lasso
    private func rolled(at point: CGPoint) {
        guard !viewOnly else { return }
        if #available(iOS 17.5, *), let feedback = holdFeedback as? UICanvasFeedbackGenerator {
            feedback.pathCompleted(at: point)
        }
        Log.ink.info("Pencil zweimal hin und her gedreht: Lasso umschalten")
        onToggleLasso()
    }

    // MARK: Lasso-Auswahl mit zwei Fingern vergrößern, verkleinern, drehen (Wunsch 13.12.)

    /// Fassen zwei Finger bei `a` und `b` (Seitenpunkte) die Auswahl? Nur mit dem Lasso und wenn man bearbeiten darf,
    /// nicht während der Pencil schwebt oder eben schrieb (dann liegt eher der Handballen auf), nicht unter einem Fenster,
    /// und nur, wenn PencilKit gerade eine Auswahl zeigt, die sich verformen lässt (PencilKitSelection). Die Mitte der
    /// Finger liegt auf der Auswahl oder bis 40 Bildschirmpunkte daneben: Um eine kleine Auswahl (ein Wort) legt man die
    /// Finger eher außen herum, auf eine große beide darauf
    private func pinchGrabs(_ a: CGPoint, _ b: CGPoint) -> Bool {
        guard k > 0, !viewOnly, canvas.tool is PKLassoTool, !pencilNear, !toolBusy, presentedViewController == nil,
              let selection = PencilKitSelection.find(in: canvas, pages: pagesView, k: k)
        else { return false }
        let s = k * canvas.zoomScale
        let area = selection.frame(in: pagesView).insetBy(dx: -40 / s, dy: -40 / s)
        let mid = CGPoint(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2)
        let grabbed = area.contains(mid)
        #if DEBUG
        NSLog("Asks-Debug: zwei Finger %@ (Mitte %@, Auswahl mit Rand %@)", grabbed ? "fassen die Auswahl" : "neben der Auswahl",
              "\(mid)", "\(area)")
        #endif
        return grabbed
    }

    @objc private func handleSelectionPinch(_ g: SelectionPinchGesture) {
        switch g.state {
        case .began: reshapeBegan(g.start)
        case .changed: reshapeChanged(g.current)
        case .ended: reshapeEnded(cancelled: false)
        case .cancelled, .failed: reshapeEnded(cancelled: true)
        default: break
        }
    }

    /// Zwei Finger fassen die Auswahl (Seitenpunkte): Ihre Liste geht zu, die Seite steht still, PencilKits eigenes
    /// Verschieben (falls der erste Finger es schon begann) bricht ab, und PencilKit beginnt zu verformen. Für den Rest
    /// der App ist das wie ein Werkzeug in Gebrauch: Fremde Striche warten, bis es fertig ist
    private func reshapeBegan(_ start: (CGPoint, CGPoint)) {
        if let old = reshape {
            reshape = nil
            old.selection.cancel()
        }
        guard k > 0, let selection = PencilKitSelection.find(in: canvas, pages: pagesView, k: k) else { return }
        selection.report = { [weak self] text in self?.reshapeLog(text) }
        canvas.selectionReshaped()
        lockScrolling()
        let stopped = selection.cancelRunningGestures(keeping: [selectionPinch, canvas.drawingGestureRecognizer])
        guard selection.begin() else {
            unlockScrollingSoon()
            return reshapeLog("PencilKit beginnt nicht")
        }
        usingTool = true
        toolUsedSinceSave = true
        reshape = (selection, (CGPoint(x: start.0.x * k, y: start.0.y * k), CGPoint(x: start.1.x * k, y: start.1.y * k)))
        let way = "\(selection.route.rawValue)/\(selection.convention.rawValue)"
        let note = stopped.isEmpty ? "" : ", abgebrochen: " + stopped.joined(separator: " ")
        reshapeLog("beginnt (\(way))\(note)")
    }

    /// Die Finger jetzt (Seitenpunkte): die Auswahl so, wie sie sie halten
    private func reshapeChanged(_ now: (CGPoint, CGPoint)) {
        guard let reshape else { return }
        let fingers = (CGPoint(x: now.0.x * k, y: now.0.y * k), CGPoint(x: now.1.x * k, y: now.1.y * k))
        reshape.selection.change(Similarity.transform(from: reshape.start, to: fingers))
    }

    /// Ein Finger hob ab (fertig: PencilKit legt die Striche so ab, mit Rückgängig) oder das System brach ab (die
    /// Auswahl springt zurück). Danach wie nach dem Verschieben einer Auswahl: Das Lasso passt nicht mehr zu ihr
    /// („Claude fragen“ will ein neues), und ihre Liste richtet sich nach den Strichen, die seit dem Lasso wanderten
    /// (selectionInkOnCanvas)
    private func reshapeEnded(cancelled: Bool) {
        guard let current = reshape else { return }
        reshape = nil
        let glow = cancelled ? current.selection.cancel() : current.selection.end()
        usingTool = false
        lastToolEnd = Date()
        unlockScrollingSoon()
        applyPendingWhenIdle()
        if !cancelled {
            lassoPath = nil
            movedLasso = nil
        }
        reshapeLog((cancelled ? "abgebrochen" : "fertig") + ", " + glow)
    }

    /// Protokoll „Auswahl mit zwei Fingern: …“ (im Debug-Build auch mit NSLog, also in der Ausgabe des Simulators)
    private func reshapeLog(_ text: String) {
        Log.ink.info("Auswahl mit zwei Fingern: \(text, privacy: .public)")
        #if DEBUG
        NSLog("Asks-Debug: Auswahl mit zwei Fingern: %@", text)
        #endif
    }

    // MARK: Handballen: solange der Pencil schwebt oder schreibt, bewegt sich die Seite nicht

    private var unlockWork: DispatchWorkItem?

    private func lockScrolling() {
        unlockWork?.cancel()
        unlockWork = nil
        guard canvas.isScrollEnabled else { return }
        canvas.isScrollEnabled = false
        canvas.pinchGestureRecognizer?.isEnabled = false
    }

    /// Kurz warten: zwischen Schweben und Aufsetzen (und zwischen zwei Wörtern) soll nichts freigegeben werden. Schwebt
    /// der Pencil inzwischen über der Liste einer Auswahl, gibt erst das Ende davon frei
    private func unlockScrollingSoon() {
        unlockWork?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self, !self.panelHovered else { return }
            self.canvas.isScrollEnabled = true
            self.canvas.pinchGestureRecognizer?.isEnabled = true
        }
        unlockWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6, execute: work)
    }

    /// Der Pencil schwebt über der Liste einer Lasso-Auswahl (oder nicht mehr). Sie liegt neben der Fläche, deren
    /// Schwebe-Geste dort endet: Ohne das hier gäbe die Seite 0,6 s später den Handballen frei, und ein Neuzeichnen nach
    /// dem Radieren (wartet auf pencilNear) hebe Auswahl und Liste auf, während der Pencil zur Liste geht
    private func panelHover(_ hovering: Bool) {
        guard isPad else { return }
        if hovering {
            panelHovered = true
            lockScrolling()
        } else if panelHovered {
            panelHovered = false
            lastHoverEnd = Date()
            unlockScrollingSoon()
        }
    }

    func canvasViewDidBeginUsingTool(_ canvasView: PKCanvasView) {
        usingTool = true
        toolUsedSinceSave = true
        // Handballen gibt es nur am iPad; am iPhone soll ein zweiter Finger weiter scrollen können
        if isPad { lockScrolling() }
    }

    func canvasViewDidEndUsingTool(_ canvasView: PKCanvasView) {
        usingTool = false
        lastToolEnd = Date()
        lastInkEnd = lastToolEnd
        unlockScrollingSoon()
        applyPendingWhenIdle()
    }

    private func moveCursor(to p: CGPoint) {
        eraserCursor.center = p
        eraserCursor.isHidden = false
    }

    // MARK: Pencil Pro: Drücken schaltet das Lasso ein und aus, Doppeltippen wechselt zum Radierer

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveSqueeze squeeze: UIPencilInteraction.Squeeze) {
        if squeeze.phase == .ended { onSqueeze() }
    }

    @available(iOS 17.5, *)
    func pencilInteraction(_ interaction: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) {
        onToggleEraser()
    }

    // Ältere iPadOS-Versionen kennen nur das Doppeltippen
    func pencilInteractionDidTap(_ interaction: UIPencilInteraction) {
        onToggleEraser()
    }

    // MARK: Seiten

    private func relayout() {
        if let pdf {
            layout = .pdf(pdf)
        } else {
            layout = .notebook(pages: pageCount)
        }
        // Nur fehlende Seiten anlegen, vorhandene bleiben (sonst würden sie neu gezeichnet)
        for i in pagesView.subviews.count..<layout.frames.count {
            let content: PageView.Content
            if let pdf, let page = pdf.page(at: i + 1) { content = .pdf(page) } else { content = .grid }
            pagesView.addSubview(PageView(frame: layout.frames[i], content: content))
        }
        updatePixelScale()
        updateContentSize()
        reloadAskMarks()
        reloadGapMarks(fetch: gapState == nil)
        finder.layoutChanged(layout.frames)
    }

    /// Alle Seiten neu anlegen, wenn sich Reihenfolge oder Inhalt der Seiten geändert hat
    private func rebuildPages() {
        for v in pagesView.subviews { v.removeFromSuperview() }
        relayout()
    }

    private func updatePixelScale() {
        for case let page as PageView in pagesView.subviews { page.pixelScale = k }
        notesOverlay.pixelScale = k
    }

    private func updateContentSize() {
        let s = k * canvas.zoomScale
        pagesView.transform = .identity
        pagesView.bounds = CGRect(x: 0, y: 0, width: PageLayout.width, height: layout.totalHeight)
        pagesView.layer.position = .zero
        pagesView.transform = CGAffineTransform(scaleX: s, y: s)
        pointerOverlay.transform = .identity
        pointerOverlay.bounds = pagesView.bounds
        pointerOverlay.layer.position = .zero
        pointerOverlay.transform = CGAffineTransform(scaleX: s, y: s)
        notesOverlay.transform = .identity
        notesOverlay.bounds = pagesView.bounds
        notesOverlay.layer.position = .zero
        notesOverlay.transform = CGAffineTransform(scaleX: s, y: s)
        finder.overlay.transform = .identity
        finder.overlay.bounds = pagesView.bounds
        finder.overlay.layer.position = .zero
        finder.overlay.transform = CGAffineTransform(scaleX: s, y: s)
        finder.overlay.scale = s
        askOverlay.layout(scale: s)
        gapOverlay.layout(scale: s, pageBounds: pagesView.bounds)
        canvas.contentSize = CGSize(width: PageLayout.width * s, height: layout.totalHeight * s)
        if finder.isOpen { finder.overlay.visibleChanged(visiblePageRect()) }
    }

    /// Unterkante der Tinte in Seitenpunkten (nil = keine Tinte)
    private var inkBottom: CGFloat? {
        let bounds = canvas.drawing.bounds
        guard k > 0, !bounds.isNull, !bounds.isEmpty, bounds.maxY.isFinite else { return nil }
        return bounds.maxY / k
    }

    /// Im Notizbuch kommt eine neue leere Seite dazu, sobald auf der letzten geschrieben wird
    private func growIfNeeded() {
        guard pdf == nil, let bottom = inkBottom else { return }
        var grew = false
        while let last = PageLayout.notebook(pages: pageCount).frames.last, bottom > last.minY {
            pageCount += 1
            grew = true
        }
        if grew { relayout() }
    }

    // MARK: PKCanvasViewDelegate

    func canvasViewDrawingDidChange(_ canvasView: PKCanvasView) {
        guard !settingDrawing else { return }
        #if DEBUG
        if lasso { NSLog("Asks-Debug: Zeichnung geändert (Lasso), %ld Striche", canvas.drawing.strokes.count) }
        #endif
        dirty = true
        localChanged = true
        syncSoon()
        growIfNeeded()
        gapInkChanged()
        pendingSave?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.saveNow() }
        pendingSave = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 1, execute: work)
    }

    func scrollViewDidZoom(_ scrollView: UIScrollView) {
        let s = k * scrollView.zoomScale
        pagesView.transform = CGAffineTransform(scaleX: s, y: s)
        pointerOverlay.transform = CGAffineTransform(scaleX: s, y: s)
        notesOverlay.transform = CGAffineTransform(scaleX: s, y: s)
        finder.overlay.transform = CGAffineTransform(scaleX: s, y: s)
        finder.overlay.scale = s
        if finder.isOpen { finder.overlay.visibleChanged(visiblePageRect()) }
        askOverlay.layout(scale: s)
        gapOverlay.layout(scale: s)
    }

    func scrollViewDidEndZooming(_ scrollView: UIScrollView, with view: UIView?, atScale scale: CGFloat) {
        updateContentSize()
    }

    /// Speichert im Hintergrund (Umrechnen und Kodieren der ganzen Zeichnung soll den Stift nie bremsen)
    @objc func saveNow() {
        pendingSave?.cancel()
        pendingSave = nil
        remoteSave?.cancel()
        remoteSave = nil
        guard dirty || remoteUnsaved, k > 0 else { return }
        // Nur eigene Änderungen zählen als Bearbeitung (modified), übernommene fremde nicht
        let touch = dirty
        let current = canvas.drawing
        // Bloßes Öffnen (PencilKit meldet manchmal verspätet eine „Änderung“) soll nichts speichern und nichts als
        // bearbeitet markieren: Ohne Werkzeug seither vergleicht der Hintergrund mit dem letzten Stand. Eingefügte
        // fremde Striche stehen dagegen sicher noch nicht in der Datei, dann wird jedenfalls geschrieben.
        let base = dirty && !toolUsedSinceSave ? baseline : nil
        let force = remoteUnsaved
        dirty = false
        remoteUnsaved = false
        store.saveDrawing(current, toPage: toPage, for: doc.id, pageCount: pageCount, touch: touch,
                          unlessEqualTo: base, force: force)
        baseline = current
        toolUsedSinceSave = false
        schedulePersist()
    }

    @objc private func appWillResignActive() {
        if !toolBusy { applyPending() }
        saveNow()
        persistSyncStateNow()
        // Vortragsmodus: Fotos ohne gewählte Stelle (etwa das iPad gesperrt, während die Bitte stand) gehen ans Ende,
        // statt im Speicher zu warten (Fotos von Zetteln warten weiter auf die Stelle)
        if photoTalk { photoPlacementInterrupted() }
    }

    /// Im Hintergrund holt Rückgängig nichts mehr zurück (wie beim Löschen in der Bibliothek): Mit „Remove Claude's
    /// Marks“ Weggeräumtes jetzt löschen, damit die anderen Geräte es nicht noch stundenlang zeigen. Nicht schon beim
    /// Inaktivwerden (Kontrollzentrum, Mitteilungen): Dort kommt er gleich zurück
    @objc private func appDidEnterBackground() {
        for clearing in markClearings.allObjects {
            clearing.finish()
            // Der Schritt holte nichts mehr zurück: aus dem Stapel, damit ↶ gleich das Nächste zurücknimmt
            canvas.undoManager?.removeAllActions(withTarget: clearing)
        }
        markClearings.removeAllObjects()
    }
}

// MARK: Teilen: Seite oder ganzes Dokument als PDF oder Bild

enum ShareKind {
    case pagePDF, pageImage, documentPDF
    /// Seite in den Ausgang für einen Empfänger: "claude" oder "chatgpt"
    case sendTo(String)
    /// Ganzes Dokument als ein PDF in den Ausgang (höchstens `maxPagesToAI` Seiten)
    case sendDocumentTo(String)
}

extension CanvasController {
    /// Bildschirmmitte in Seitenpunkten des Dokuments (wie `layout.frames`)
    var viewCenterY: CGFloat {
        guard k > 0 else { return 0 }
        return (canvas.contentOffset.y + canvas.bounds.height / 2) / (k * canvas.zoomScale)
    }

    /// Halbe Höhe des sichtbaren Bereichs in Seitenpunkten des Dokuments
    var visibleHalfHeight: CGFloat {
        guard k > 0 else { return 0 }
        return canvas.bounds.height / 2 / (k * canvas.zoomScale)
    }

    /// Seite, deren Mitte gerade am nächsten zur Bildschirmmitte liegt
    var currentPageIndex: Int {
        guard k > 0 else { return 0 }
        let s = k * canvas.zoomScale
        let y = (canvas.contentOffset.y + canvas.bounds.height / 2) / s
        return layout.frames.indices.min { abs(layout.frames[$0].midY - y) < abs(layout.frames[$1].midY - y) } ?? 0
    }

    /// Tinte und Seiten zum Stand von jetzt; die Notizen kommen mit `settledNotes`
    private var exporter: PageExport {
        PageExport(frames: layout.frames, pdf: pdf,
                   ink: canvas.drawing.transformed(using: CGAffineTransform(scaleX: 1 / k, y: 1 / k)))
    }

    /// Notizen von Claude für die Übersicht (was noch nicht gesetzt ist, fehlt; sie zeichnet nach, sobald es da ist)
    var exportNotes: [Int: [PageExport.Note]] {
        NotesOverlay.forExport(sync.asks.asks(doc.id), frames: layout.frames, pagesVersion: currentPagesVersion)
    }

    /// Die Notizen für einen Export zum Stand von jetzt (Fragen, Seiten und Seitenstand wie die Tinte). Fehlt einer
    /// Notiz auf `pages` noch der gesetzte Text (Dokument eben geöffnet, WebKit beendet), wird er gesetzt und darauf
    /// gewartet, höchstens 5 s; Notizen auf anderen Seiten halten nicht auf
    private func settledNotes(pages: ClosedRange<Int>) -> @MainActor () async -> [Int: [PageExport.Note]] {
        let asks = sync.asks.asks(doc.id), frames = layout.frames, pv = currentPagesVersion
        // Wie NotesOverlay.set: gezeigte Notizen dieses Seitenstands, deren Text noch nicht gesetzt ist
        var missing: [AskNote] = []
        for ask in asks where ask.isWrite && ask.pv <= pv {
            for (_, note) in ask.shownNotes where pages.contains(note.page) && frames.indices.contains(note.page) {
                let blank = note.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                if !blank, NoteTypesetter.cached(note) == nil { missing.append(note) }
            }
        }
        return { [missing] in
            if !missing.isEmpty { _ = await NoteTypesetter.ready(missing, seconds: 5) }
            return NotesOverlay.forExport(asks, frames: frames, pagesVersion: pv)
        }
    }

    /// Aktueller Name (inzwischen vielleicht umbenannt, auch auf einem anderen Gerät)
    private var currentTitle: String { store.documents.first { $0.id == doc.id }?.title ?? doc.title }

    /// Name als Dateiname (Export, Briefkasten). Was Mac, Windows oder OneDrive in Dateinamen nicht nehmen, wird
    /// ersetzt oder fällt weg: „/“ trennt Ordner, „:“ (in der Uhrzeit neuer Notizbücher) zeigt der Mac als „/“,
    /// \ | * ? " < > lehnen Windows und OneDrive ab, ebenso Punkte und Leerzeichen am Ende; ein Punkt am Anfang
    /// versteckt die Datei. Sehr lange Namen werden gekürzt (Dateinamen haben höchstens 255 Bytes)
    static func fileName(_ title: String) -> String {
        var name = ""
        for ch in title {
            switch ch {
            case "/", "\\", "|": name.append("-")
            case ":": name.append(".")
            case "*", "?", "\"", "<", ">": continue
            default:
                // Steuerzeichen (Zeilenumbruch, Tabulator …) als Leerzeichen
                let control = ch.unicodeScalars.contains { $0.value < 0x20 || (0x7F...0x9F).contains($0.value) }
                name.append(control ? " " : ch)
            }
        }
        let edges = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "."))
        // Platz für Zusätze wie „ – Seiten 1-50.pdf“
        var short = ""
        for ch in name.trimmingCharacters(in: edges) {
            if short.utf8.count + String(ch).utf8.count > 200 { break }
            short.append(ch)
        }
        short = short.trimmingCharacters(in: edges)
        return short.isEmpty ? "Notes" : short
    }

    /// Über dem zeigen, was gerade offen ist (etwa der Karte mit der Antwort am iPhone): Sonst zeigt UIKit nichts
    func presentOnTop(_ controller: UIViewController) {
        topPresenter.present(controller, animated: true)
    }

    /// Das Oberste, was gerade gezeigt wird (ohne das, was sich schon schließt), sonst die Leinwand
    private var topPresenter: UIViewController {
        var host: UIViewController = self
        while let next = host.presentedViewController, !next.isBeingDismissed { host = next }
        return host
    }

    func share(_ kind: ShareKind, from sourceRect: CGRect) {
        saveNow()
        let i = currentPageIndex
        if case .sendTo(let recipient) = kind {
            sendPage(i, to: recipient)
            return
        }
        if case .sendDocumentTo(let recipient) = kind {
            sendDocument(to: recipient)
            return
        }
        // Graue Schrift sieht nur Mathias (PrivateInk): Seite als PDF oder Bild und alles als PDF ohne sie. „Send to
        // Claude / ChatGPT“ oben behält sie (für ihn selbst); Walters Ausgabe kennt kein privates Grau
        let snap = Edition.isWalter ? exporter : exporter.withoutPrivateInk()
        let title = Self.fileName(currentTitle)
        let pages = layout.frames.count
        // Notizen der Seiten, die hinausgehen
        let notePages: ClosedRange<Int>
        if case .documentPDF = kind { notePages = 0...max(pages - 1, 0) } else { notePages = i...i }
        let notes = settledNotes(pages: notePages)
        // Großes PDF: Hinweis, bis es fertig ist (nur diesen räumt das Ende wieder weg, keinen fremden)
        let showsProgress: Bool
        if case .documentPDF = kind, pages > 10 { showsProgress = true } else { showsProgress = false }
        if showsProgress { onFlashTimed("Creating a PDF with \(pages) pages …", 30) }
        // Hinweise auch, wenn diese Leinwand inzwischen zu ist (Tab gewechselt): Sie erscheinen dann im sichtbaren Tab
        let flash = onFlashTimed
        Task { [weak self] in
            var e = snap
            e.notes = await notes()
            let export = e
            do {
                let url = try await PageExport.run { () -> URL in
                    let tmp = FileManager.default.temporaryDirectory
                    switch kind {
                    case .pagePDF:
                        let url = tmp.appendingPathComponent("\(title) – Page \(i + 1).pdf")
                        try export.writePDF(pages: [i], to: url, inkScale: 4)
                        return url
                    case .documentPDF:
                        let url = tmp.appendingPathComponent("\(title).pdf")
                        try export.writePDF(pages: Array(export.frames.indices), to: url, inkScale: 3)
                        return url
                    default:
                        let url = tmp.appendingPathComponent("\(title) – Page \(i + 1).png")
                        try export.pngData(page: i).write(to: url, options: .atomic)
                        return url
                    }
                }
                if showsProgress { flash("", 0) }
                guard let self else { return }
                let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = self.view
                sheet.popoverPresentationController?.sourceRect = sourceRect
                self.presentOnTop(sheet)
            } catch {
                flash("Export failed: \(error.localizedDescription)", 3)
            }
        }
    }

    /// Ganzes Dokument höchstens so viele Seiten an Claude oder ChatGPT
    static let maxPagesToAI = 80

    /// Ganzes Dokument (Hintergrund und Notizen) als ein PDF an Claude oder ChatGPT
    private func sendDocument(to recipient: String) {
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        let count = min(layout.frames.count, Self.maxPagesToAI)
        let cut = layout.frames.count > count
        let title = Self.fileName(currentTitle)
        let name = cut ? "\(title) – Pages 1-\(count).pdf" : "\(title).pdf"
        let who = recipient == "claude" ? "Claude" : "ChatGPT"
        let snap = exporter, notes = settledNotes(pages: 0...max(count - 1, 0))
        onFlashTimed("Sending …", 60)
        let sync = self.sync
        // Das Ergebnis auch melden, wenn diese Leinwand inzwischen zu ist (Tab gewechselt)
        let flash = onFlashTimed
        Task {
            var e = snap
            e.notes = await notes()
            let export = e
            do {
                let pdf = try await PageExport.run { () -> Data in
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".pdf")
                    defer { try? FileManager.default.removeItem(at: url) }
                    try export.writePDF(pages: Array(0..<count), to: url, inkScale: 2)
                    return try Data(contentsOf: url)
                }
                try await sync.sendToOutbox(to: recipient, name: name, data: pdf, type: "application/pdf")
                flash(cut ? "Pages 1–\(count) are ready for \(who)" : "The whole document is ready for \(who)", 2.5)
            } catch {
                flash("Sending failed: \(error.localizedDescription)", 3)
            }
        }
    }

    /// Legt die Seite als PDF und als Bild in den Ausgang des Briefkastens, wo Claude oder Codex sie abholen
    private func sendPage(_ i: Int, to recipient: String) {
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        let base = "\(Self.fileName(currentTitle)) – Page \(i + 1)"
        let snap = exporter, notes = settledNotes(pages: i...i)
        onFlashTimed("Sending …", 30)
        let sync = self.sync
        // Das Ergebnis auch melden, wenn diese Leinwand inzwischen zu ist (Tab gewechselt)
        let flash = onFlashTimed
        Task {
            var e = snap
            e.notes = await notes()
            let export = e
            do {
                let (pdf, png) = try await PageExport.run { () -> (Data, Data) in
                    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".pdf")
                    defer { try? FileManager.default.removeItem(at: url) }
                    try export.writePDF(pages: [i], to: url, inkScale: 4)
                    return (try Data(contentsOf: url), export.pngData(page: i))
                }
                try await sync.sendToOutbox(to: recipient, name: base + ".pdf", data: pdf, type: "application/pdf")
                try await sync.sendToOutbox(to: recipient, name: base + ".png", data: png, type: "image/png")
                flash("Page \(i + 1) is ready for \(recipient == "claude" ? "Claude" : "ChatGPT")", 2.5)
            } catch {
                flash("Sending failed: \(error.localizedDescription)", 3)
            }
        }
    }
}

// MARK: Seiten löschen und einfügen (Seitenübersicht)

/// Wie die letzte Seitenänderung rückgängig zu machen ist, für „Rückgängig“ in der Übersicht.
/// Rückgängig rechnet die Seiten zurück, statt den alten Stand einzusetzen: Striche, die inzwischen
/// von anderen Geräten kamen, bleiben so erhalten.
struct PageUndo {
    /// Striche der gelöschten Seiten (Seitenpunkte, Koordinaten vor der Änderung)
    let removed: [PKStroke]
    /// Für jede Seite jetzt: welche Seite sie vorher war (nil = eingefügte Seite)
    let inverse: (Int) -> Int?
    /// Seitenzahl des Notizbuchs vor der Änderung
    let pageCount: Int
    /// Kopie des PDFs vor der Änderung (nur bei PDF-Dokumenten)
    let pdfBackup: URL?
    /// Fragen an Claude auf gelöschten Seiten: unsichtbar, bis Rückgängig sie zurückbringt oder das Ende des
    /// Rückgängig sie löscht
    var hiddenAsks: [String] = []
}

struct PageEditError: LocalizedError {
    let errorDescription: String?
}

/// Was die Übersicht für ihre Vorschaubilder braucht. Umrechnen und Sortieren der Striche läuft im Hintergrund.
struct OverviewSource: @unchecked Sendable {
    let frames: [CGRect]
    let pdf: CGPDFDocument?
    /// Zeichnung der Leinwand und wie sie in Seitenpunkte umzurechnen ist
    let ink: PKDrawing
    let toPage: CGAffineTransform
    var notes: [Int: [PageExport.Note]] = [:]

    func build() -> PageExport {
        var export = PageExport(frames: frames, pdf: pdf, ink: ink.transformed(using: toPage)).indexed()
        export.notes = notes
        return export
    }
}

extension CanvasController {
    /// Momentaufnahme aller Seiten für die Übersicht (fremde Striche zuerst einfügen)
    func overviewSource() -> OverviewSource {
        applyPending()
        saveNow()
        return OverviewSource(frames: layout.frames, pdf: pdf, ink: canvas.drawing,
                              toPage: CGAffineTransform(scaleX: 1 / max(k, 0.0001), y: 1 / max(k, 0.0001)),
                              notes: exportNotes)
    }

    var canUndoPageChange: Bool { pageUndo != nil }
    var pageTotal: Int { layout.frames.count }

    /// Springt so, dass Seite `i` (oder die Stelle `offset` Seitenpunkte darunter) oben unter der Leiste beginnt
    func scrollToPage(_ i: Int, offset: CGFloat = 0) {
        guard k > 0, layout.frames.indices.contains(i) else { return }
        let s = k * canvas.zoomScale
        let top = canvas.contentInset.top
        let maxY = max(canvas.contentSize.height + canvas.contentInset.bottom - canvas.bounds.height, -top)
        let y = min(max((layout.frames[i].minY + offset - layout.gap) * s - top, -top), maxY)
        canvas.setContentOffset(CGPoint(x: canvas.contentOffset.x, y: y), animated: false)
        sendView(force: true)
        // Nach einem großen Sprung blieb selten eine Kachel der Tinte leer; neu aufbauen lassen
        redrawInkSoon()
    }

    /// Seiten, auf denen etwas steht
    private func inkedPages() -> Set<Int> {
        guard k > 0, !layout.frames.isEmpty else { return [] }
        var pages = Set<Int>()
        for stroke in canvas.drawing.strokes {
            pages.insert(layout.page(at: stroke.renderBounds.midY / k))
        }
        return pages
    }

    /// Löscht Seiten samt ihren Notizen; die Seiten darunter rücken nach
    func deletePages(_ pages: Set<Int>, done: @escaping (String?) -> Void) {
        // Schon verlassen (etwa die Uhrzeit getippt, während ein Menü noch zuging): nichts mehr an der Datei ändern
        guard !left else { done("The document is already closed"); return }
        guard !restructuring else { done("One moment, the last change is still in progress"); return }
        var gone = pages.filter { layout.frames.indices.contains($0) }
        guard !gone.isEmpty else { done(nil); return }
        let count = layout.frames.count
        if pdf != nil {
            if gone.count >= count {
                done("At least one page must remain")
                return
            }
        } else {
            // Nach der letzten beschriebenen Seite bleibt immer eine leere (sie käme sofort wieder)
            let lastInk = inkedPages().max() ?? -1
            let tail = (lastInk + 1)..<count
            if !tail.isEmpty, tail.allSatisfy({ gone.contains($0) }), let keep = tail.last { gone.remove(keep) }
            guard !gone.isEmpty else {
                done("The blank page at the end always stays")
                return
            }
        }
        let sorted = gone.sorted()
        // Neue Nummer jeder alten Seite (nil = gelöscht)
        var newIndex: [Int?] = []
        var shift = 0
        for i in 0..<count {
            if gone.contains(i) {
                newIndex.append(nil)
                shift += 1
            } else {
                newIndex.append(i - shift)
            }
        }
        let table = newIndex
        let mapping: (Int) -> Int? = { i in i >= 0 && i < table.count ? table[i] : i - sorted.count }
        // Rückweg: Seite n jetzt war vorher die n-te verbliebene; danach Gewachsenes rückt um die gelöschten nach
        let survivors = (0..<count).filter { !gone.contains($0) }
        let inverse: (Int) -> Int? = { n in n < survivors.count ? survivors[n] : n + sorted.count }
        var edit: (@Sendable (PDFDocument) throws -> Void)?
        if pdf != nil {
            edit = { doc in
                for i in sorted.reversed() { doc.removePage(at: i) }
            }
        }
        restructure(pageDelta: -sorted.count, mapping: mapping, inverse: inverse, pdfEdit: edit, done: done)
    }

    /// Fügt eine leere karierte Seite ein, sodass sie Seite `index` wird
    func insertBlankPage(at index: Int, done: @escaping (String?) -> Void) {
        guard !left else { done("The document is already closed"); return }
        guard !restructuring else { done("One moment, the last change is still in progress"); return }
        let j = min(max(index, 0), layout.frames.count)
        let mapping: (Int) -> Int? = { i in i >= j ? i + 1 : i }
        let inverse: (Int) -> Int? = { n in n < j ? n : (n == j ? nil : n - 1) }
        var edit: (@Sendable (PDFDocument) throws -> Void)?
        if pdf != nil { edit = { doc in
            // So breit wie die Nachbarseite, im Format A4
            let neighbor = doc.page(at: max(j - 1, 0))
            var width: CGFloat = 595.28
            if let neighbor {
                let box = neighbor.bounds(for: .cropBox)
                width = abs(neighbor.rotation) % 180 == 90 ? box.height : box.width
            }
            guard let page = PDFDocument(data: CanvasController.gridPagePDF(width: width))?.page(at: 0) else {
                throw PageEditError(errorDescription: "Could not create a blank page")
            }
            doc.insert(page, at: j)
        } }
        restructure(pageDelta: 1, mapping: mapping, inverse: inverse, pdfEdit: edit, done: done)
    }

    /// Eine karierte Seite als einseitiges PDF (für das Einfügen in PDF-Dokumente)
    nonisolated static func gridPagePDF(width: CGFloat) -> Data {
        let height = width * 297 / 210
        let renderer = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: width, height: height))
        return renderer.pdfData { c in
            c.beginPage()
            let s = width / PageLayout.width
            c.cgContext.scaleBy(x: s, y: s)
            PageView.drawGrid(in: c.cgContext, rect: CGRect(x: 0, y: 0, width: PageLayout.width, height: PageLayout.a4Height),
                              lineWidth: 0.5)
        }
    }

    /// Holt sofort, was am Server neu ist, und bringt es auf die Leinwand: Vor einer Seitenänderung soll alles,
    /// was andere schon geschrieben haben, mit seiner Seite mitrücken. Eigenes geht erst danach hinaus
    /// (es bekommt durch das Verschieben ohnehin neue IDs).
    private func fetchRemoteNow() async {
        if let running = syncTask { await running.value }
        for _ in 0..<3 {
            guard let warmup = idWarmup else { break }
            await warmup.value
        }
        if sync.isConfigured, k > 0 {
            await sync.syncStrokes(doc.id, snapshot: nil)
        }
        applyPending()
    }

    /// Macht die letzte Seitenänderung rückgängig
    func undoPageChange(done: @escaping (String?) -> Void) {
        guard !left else { done("The document is already closed"); return }
        guard let undo = pageUndo, !restructuring else { done(nil); return }
        pageUndo = nil
        restructuring = true
        Task { [weak self] in
            guard let self else { return }
            // Wie beim Ändern der Seiten: eben anderswo gestellte Fragen rücken mit
            self.sync.asks.refresh(self.doc.id)
            await self.fetchRemoteNow()
            await self.sync.asks.waitIdle(self.doc.id, upTo: 4)
            // Eine eingefügte Seite fiele mit allem darauf weg. Steht inzwischen etwas darauf (auch von anderen
            // Geräten oder Gästen), lieber nicht rückgängig machen
            let before = self.layout
            if self.pageDrawing().strokes.contains(where: { undo.inverse(before.page(at: $0.renderBounds.midY)) == nil }) {
                self.pageUndo = undo
                self.restructuring = false
                self.syncCycle()
                done("The inserted page has content now. Delete the page to remove it.")
                return
            }
            if let backup = undo.pdfBackup {
                let url = self.store.pdfURL(self.doc.id)
                do {
                    _ = try FileManager.default.replaceItemAt(url, withItemAt: backup)
                } catch {
                    // Nichts geändert: Rückgängig bleibt möglich (und räumt sonst beim Schließen der Übersicht auf)
                    self.pageUndo = undo
                    self.restructuring = false
                    self.syncCycle()
                    done("Undo failed: \(error.localizedDescription)")
                    return
                }
                guard let restored = CGPDFDocument(url as CFURL) else {
                    // Die Seiten bleiben gelöscht, die Fragen darauf mit
                    self.sync.asks.dropHidden(self.doc.id, undo.hiddenAsks, place: self.notePlacer())
                    self.restructuring = false
                    self.syncCycle()
                    done("Undo failed: the PDF can't be opened")
                    return
                }
                self.pdf = restored
            }
            let current = self.layout
            let strokes = self.pageDrawing().strokes
            // Notizbuch: so viele Seiten, dass auch inzwischen gewachsene Seiten einen Platz haben
            let target = self.pdf.map { PageLayout.pdf($0) } ?? PageLayout.notebook(pages: undo.pageCount + current.frames.count)
            let moved = CanvasController.move(strokes, from: current, to: target, mapping: undo.inverse)
            self.commitPages(PKDrawing(strokes: moved.kept + undo.removed), pageCount: undo.pageCount,
                             pdfChanged: undo.pdfBackup != nil)
            // Fragen an Claude rücken mit zurück; die auf den gelöschten Seiten kommen wieder
            let pv = self.currentPagesVersion, place = self.notePlacer()
            let gone = self.sync.asks.remap(self.doc.id, pv: pv, mapping: undo.inverse, place: place)
            self.sync.asks.unhide(self.doc.id, undo.hiddenAsks, pv: pv)
            self.sync.asks.dropHidden(self.doc.id, gone, place: place)
            done(nil)
        }
    }

    /// Verschiebt Striche mit ihrer Seite von `old` nach `new`; `mapping` sagt, welche Seite welche wird
    /// (nil = fällt weg). Was keiner Seite sicher zuzuordnen ist, bleibt, wo es ist: lieber an der falschen
    /// Stelle als verloren.
    private static func move(_ strokes: [PKStroke], from old: PageLayout, to new: PageLayout,
                             mapping: (Int) -> Int?) -> (kept: [PKStroke], removed: [PKStroke]) {
        var kept: [PKStroke] = [], removed: [PKStroke] = []
        guard !old.frames.isEmpty else { return (strokes, []) }
        for stroke in strokes {
            let i = old.page(at: stroke.renderBounds.midY)
            guard let j = mapping(i) else {
                removed.append(stroke)
                continue
            }
            guard j >= 0, j < new.frames.count else {
                kept.append(stroke)
                continue
            }
            var s = stroke
            s.transform = s.transform.concatenating(
                CGAffineTransform(translationX: 0, y: new.frames[j].minY - old.frames[i].minY))
            kept.append(s)
        }
        return (kept, removed)
    }

    /// Beim Schließen der Übersicht: Kopie für Rückgängig aufräumen
    func discardPageUndo() {
        if let backup = pageUndo?.pdfBackup { try? FileManager.default.removeItem(at: backup) }
        if let hidden = pageUndo?.hiddenAsks, !hidden.isEmpty {
            sync.asks.dropHidden(doc.id, hidden, place: notePlacer())
        }
        pageUndo = nil
    }

    /// Wo eine Notiz auf ihrer Seite steht, als Stelle einer Markierung (Seitenpunkte, relativ zur Seite, im Layout von
    /// jetzt); nil, wenn es ihre Seite nicht gibt. Für Fragen, deren Seite gelöscht wurde (AskStore.remap, dropHidden)
    private func notePlacer() -> @MainActor (AskNote) -> AskAnchor? {
        let frames = layout.frames
        return { note in
            guard frames.indices.contains(note.page) else { return nil }
            let page = CGRect(origin: .zero, size: frames[note.page].size)
            var r = NotePlacement.of(note, frame: page, size: NoteTypesetter.cached(note)?.size).bounds
            // Text noch nicht gesetzt und kein Rahmen: die linke obere Ecke, so breit wie die Notiz
            if r.isNull {
                r = CGRect(x: CGFloat(note.x) * page.width, y: CGFloat(note.y) * page.height,
                           width: CGFloat(NoteTypesetter.width(note)), height: 0)
            }
            return AskAnchor(page: note.page, x: Double(r.minX), y: Double(r.minY), w: Double(r.width),
                             h: Double(r.height))
        }
    }

    /// Ordnet Seiten neu: `mapping` sagt für jede alte Seite, welche neue Seite sie wird (nil = fällt weg).
    /// Zuerst wird geholt, was andere Geräte schon geschrieben haben, damit es mitrückt. Bei PDFs wird dann
    /// das PDF selbst geändert (im Hintergrund), danach rücken die Notizen mit.
    private func restructure(pageDelta: Int, mapping: @escaping (Int) -> Int?, inverse: @escaping (Int) -> Int?,
                             pdfEdit: (@Sendable (PDFDocument) throws -> Void)?, done: @escaping (String?) -> Void) {
        restructuring = true
        discardPageUndo()
        Task { [weak self] in
            guard let self else { return }
            // Fragen an Claude, die andere Geräte eben gestellt haben, sollen auch mitrücken: zugleich mit den
            // Strichen holen, danach höchstens noch 4 Sekunden darauf warten
            self.sync.asks.refresh(self.doc.id)
            await self.fetchRemoteNow()
            await self.sync.asks.waitIdle(self.doc.id, upTo: 4)
            var backup: URL?
            var newPDF: CGPDFDocument?
            if let pdfEdit {
                let url = self.store.pdfURL(self.doc.id)
                do {
                    backup = try await PageExport.run { () -> URL? in
                        let fm = FileManager.default
                        // Kopie für Rückgängig (fehlt sie, geht es eben ohne Rückgängig)
                        let copy = url.deletingLastPathComponent().appendingPathComponent("source-undo.pdf")
                        try? fm.removeItem(at: copy)
                        let saved = (try? fm.copyItem(at: url, to: copy)) != nil ? copy : nil
                        do {
                            guard let doc = PDFDocument(url: url) else {
                                throw PageEditError(errorDescription: "The PDF can't be opened")
                            }
                            try pdfEdit(doc)
                            let tmp = url.deletingLastPathComponent().appendingPathComponent("source-new.pdf")
                            try? fm.removeItem(at: tmp)
                            guard doc.write(to: tmp) else {
                                throw PageEditError(errorDescription: "The PDF can't be saved")
                            }
                            _ = try fm.replaceItemAt(url, withItemAt: tmp)
                        } catch {
                            if let saved { try? fm.removeItem(at: saved) }
                            throw error
                        }
                        return saved
                    }
                    guard let p = CGPDFDocument(url as CFURL) else {
                        throw PageEditError(errorDescription: "The changed PDF can't be opened")
                    }
                    newPDF = p
                } catch {
                    if let backup { try? FileManager.default.removeItem(at: backup) }
                    self.restructuring = false
                    self.syncCycle()
                    done("Changing pages failed: \(error.localizedDescription)")
                    return
                }
            }
            // Was eben noch kam, liegt im alten Layout: erst einfügen, dann verschieben
            self.applyPending()
            let old = self.layout
            let strokes = self.pageDrawing().strokes
            let new: PageLayout
            if let newPDF {
                self.pdf = newPDF
                new = .pdf(newPDF)
            } else {
                new = .notebook(pages: max(old.frames.count + pageDelta, 1))
            }
            let moved = CanvasController.move(strokes, from: old, to: new, mapping: mapping)
            self.pageUndo = PageUndo(removed: moved.removed, inverse: inverse, pageCount: old.frames.count, pdfBackup: backup)
            self.commitPages(PKDrawing(strokes: moved.kept), pageCount: new.frames.count, pdfChanged: newPDF != nil)
            // Fragen an Claude rücken mit ihrer Seite; die auf gelöschten Seiten bleiben bis zum Ende des Rückgängig
            self.pageUndo?.hiddenAsks = self.sync.asks.remap(self.doc.id, pv: self.currentPagesVersion, mapping: mapping,
                                                             place: self.notePlacer())
            done(nil)
        }
    }

    /// Übernimmt eine neue Seitenordnung: Zeichnung (Seitenpunkte), Seiten neu anlegen, speichern, abgleichen
    private func commitPages(_ drawing: PKDrawing, pageCount newCount: Int, pdfChanged: Bool) {
        remotePageTarget = nil
        if pdf == nil { pageCount = max(newCount, 1) }
        setDrawing(drawing.transformed(using: CGAffineTransform(scaleX: k, y: k)))
        canvas.undoManager?.removeAllActions()
        rebuildPages()
        growIfNeeded()
        redrawInkSoon()
        dirty = false
        pendingSave?.cancel()
        remoteUnsaved = false
        remoteSave?.cancel()
        remoteSave = nil
        store.saveDrawing(drawing, for: doc.id, pageCount: pageCount, touch: true)
        // Neue Seitenversion: Andere Geräte übernehmen Seitenzahl bzw. PDF, auch wenn sie inzwischen selbst
        // etwas gespeichert haben
        store.notePagesChanged(doc.id, pdf: pdfChanged, pageCount: pageCount)
        // Alle Striche darunter haben neue IDs: viel hochzuladen, was danach geschrieben wird, geht vor
        let bulk = sync.noteBulkChange(doc.id)
        if pdfChanged {
            // Die verschobenen Striche erst schicken, wenn das neue PDF am Server ist (höchstens 30 s warten)
            sync.notePDFUploadPending(doc.id)
            pdfHoldUntil = Date().addingTimeInterval(30)
            nextHoldRetry = Date().addingTimeInterval(6)
        }
        localChanged = true
        restructuring = false
        schedulePersist()
        let id = doc.id, engine = sync
        warmUpIDs { ids in engine.noteBulkContents(id, generation: bulk, ids: Set(ids)) }
        Task { [weak self] in
            await engine.syncLibrary()
            self?.syncCycle()
        }
        syncCycle()
    }

    /// Ein anderes Gerät hat Seiten gelöscht oder eingefügt: neue Seitenzahl bzw. neues PDF übernehmen
    func remoteStructureChanged(pageCount n: Int, pdfChanged: Bool) {
        // Das eigene Rückgängig passt nicht mehr zu den neuen Seiten
        discardPageUndo()
        if pdfChanged, doc.kind == .pdf {
            pdf = CGPDFDocument(store.pdfURL(doc.id) as CFURL) ?? pdf
            if k > 0 { rebuildPages() }
        }
        if doc.kind == .notebook {
            remotePageTarget = max(n, 1)
            remoteTargetSince = Date()
            fitToRemotePageCount()
        }
        // Der neue Seitenstand gilt jetzt auch für die Markierungen. Kamen die Fragen schon vorher (mit dem neuen
        // Stand), blieben sie bis hier verborgen; ohne neu angelegte Seiten (gleiche Seitenzahl, etwa nach
        // Löschen und Rückgängig) zeigte sie sonst nichts mehr an
        reloadAskMarks()
        onPagesChanged?()
    }

    /// Ein anderes Gerät hat Seiten gelöscht und lädt die verschobenen Striche noch hoch (siehe
    /// `SyncEngine.pageTarget`): Seine Seitenzahl gilt, sobald die alten Fassungen weg sind
    private func adoptRemotePageTarget() {
        guard pdf == nil, remotePageTarget == nil, let target = sync.pageTarget(doc.id) else { return }
        remotePageTarget = target
        remoteTargetSince = Date()
        fitToRemotePageCount()
    }

    /// Notizbuch auf die gemeldete Seitenzahl bringen, aber nie eine Seite mit Notizen abschneiden.
    /// Erledigt, sobald die verschobenen Striche da sind (oder nach einer halben Minute).
    private func fitToRemotePageCount() {
        guard let target = remotePageTarget, pdf == nil, k > 0 else { return }
        var want = max(target, 1)
        if let bottom = inkBottom {
            while bottom > PageLayout.gap + CGFloat(want - 1) * (PageLayout.a4Height + PageLayout.gap) { want += 1 }
        }
        if want == target || Date().timeIntervalSince(remoteTargetSince ?? .distantPast) > 30 {
            remotePageTarget = nil
            if want == target { sync.notePageTargetReached(doc.id) }
        }
        guard want != pageCount else { return }
        pageCount = want
        rebuildPages()
    }
}

// MARK: Vorschau auf das Ziel eines Links: Radierer 0,8 s still auf einem Link (an eine Stelle im PDF oder ins Internet)

extension CanvasController {
    /// Neues PDF (Seiten geändert, Rückgängig, anderes Gerät): Die gelesenen Links gehören zum alten
    private func linksChanged() {
        // Wartete der Radierer gerade auf einem Link: Der Rest dieser Berührung radiert nichts (der Pencil steht still,
        // und sein Link gehört zum alten PDF)
        if linkHold != nil { linkPreviewTouch = true }
        cancelLinkHold()
        cancelLinkPresentation()
        linkSpots = nil
        linkScan?.cancel()
        linkScan = nil
        linkGeneration += 1
        // Erst nach dem, was gerade läuft: Wer das PDF tauscht, rechnet gleich danach die IDs der Striche neu, und auf
        // die soll das Lesen warten
        guard erasing && !viewOnly else { return }
        DispatchQueue.main.async { [weak self] in self?.loadLinksIfNeeded() }
    }

    /// Liest die Links des PDFs einmal im Hintergrund. Abgleich und Schreiben gehen vor: Das Lesen wartet, bis die IDs
    /// der Striche vorberechnet sind (darauf wartet der erste Abgleich), und läuft mit niedriger Priorität
    private func loadLinksIfNeeded() {
        // Nicht nach dem Verlassen: SwiftUI aktualisiert die Leinwand beim Schließen vielleicht noch einmal
        guard !detached, doc.kind == .pdf, pdf != nil, k > 0, linkSpots == nil, linkScan == nil else { return }
        let generation = linkGeneration
        let url = store.pdfURL(doc.id)
        let warmup = idWarmup
        // Auch die äußere Aufgabe mit niedriger Priorität: Wer auf eine Aufgabe wartet, hebt sonst deren Priorität an
        linkScan = Task(priority: .utility) { [weak self] in
            if let warmup { await warmup.value }
            guard !Task.isCancelled else { return }
            #if DEBUG
            let start = CACurrentMediaTime()
            #endif
            let scan = Task.detached(priority: .utility) { LinkPreview.scan(url) }
            let spots = await withTaskCancellationHandler { await scan.value } onCancel: { scan.cancel() }
            guard !Task.isCancelled, let self, self.linkGeneration == generation else { return }
            self.linkSpots = spots
            self.linkScan = nil
            #if DEBUG
            let links = spots.reduce(0) { $0 + $1.count }, ms = Int((CACurrentMediaTime() - start) * 1000)
            NSLog("Link-Debug: %@", "\(links) Links auf \(spots.count) Seiten gelesen in \(ms) ms")
            #endif
        }
    }

    /// Setzt der Radierer auf einem Link auf, der an eine Stelle im Dokument führt, wartet er, ob er still bleibt: nach
    /// `ringDelay` erscheint der Kreis, nach `holdDuration` die Vorschau. Ist dort kein solcher Link: false, dann
    /// radiert er gleich wie immer. `p` in Scroll-Koordinaten der Leinwand, `viewPoint` in der Ansicht
    private func beginLinkHold(at p: CGPoint, viewPoint: CGPoint) -> Bool {
        cancelLinkHold()
        guard let goal = linkGoal(at: p) else { return false }
        let ring = DispatchWorkItem { [weak self] in self?.linkHoldRing() }
        let done = DispatchWorkItem { [weak self] in self?.linkHoldElapsed() }
        let z = canvas.zoomScale
        linkHold = LinkHold(goal: goal, viewPoint: viewPoint, drawingPoint: CGPoint(x: p.x / z, y: p.y / z),
                            timers: [ring, done])
        DispatchQueue.main.asyncAfter(deadline: .now() + LinkPreview.ringDelay, execute: ring)
        DispatchQueue.main.asyncAfter(deadline: .now() + LinkPreview.holdDuration, execute: done)
        return true
    }

    /// Der Radierer bewegt sich (`p` in Scroll-Koordinaten der Leinwand, `v` in der Ansicht): radieren. Wartet er noch
    /// auf einem Link, erst wenn er den Spielraum verlässt, dann ab der Stelle, wo er aufsetzte. Nach der Vorschau
    /// radiert diese Berührung nichts mehr
    private func eraseMoved(to p: CGPoint, viewPoint v: CGPoint) {
        guard !linkPreviewTouch else { return }
        if let hold = linkHold {
            guard hypot(v.x - hold.viewPoint.x, v.y - hold.viewPoint.y) > LinkPreview.holdSlop else { return }
            endLinkHold(erasingTo: p)
        } else {
            erase(at: p)
        }
    }

    /// Ziel des Links unter dem Radierer (`p` in Scroll-Koordinaten der Leinwand). Er zählt, sobald der Kreis des
    /// Radierers ihn berührt
    private func linkGoal(at p: CGPoint) -> LinkGoal? {
        guard doc.kind == .pdf, k > 0, linkPreview == nil else { return nil }
        guard let spots = linkSpots else {
            loadLinksIfNeeded()
            return nil
        }
        let s = k * canvas.zoomScale
        let point = CGPoint(x: p.x / s, y: p.y / s)
        let i = layout.page(at: point.y)
        guard spots.indices.contains(i), !spots[i].isEmpty, layout.frames.indices.contains(i) else { return nil }
        let frame = layout.frames[i]
        return LinkPreview.goal(at: CGPoint(x: point.x - frame.minX, y: point.y - frame.minY), in: spots[i],
                                tolerance: eraserRadius / s)
    }

    /// Der Kreis erscheint; zugleich werden die Bilder der Vorschau einer Stelle im PDF im Hintergrund gezeichnet. Eine
    /// Seite im Internet lädt erst, wenn ihr Fenster kommt: Kurzes Innehalten auf einem Link soll nichts aufrufen
    private func linkHoldRing() {
        guard var hold = linkHold else { return }
        showHoldRing(duration: LinkPreview.holdDuration - LinkPreview.ringDelay)
        if case .place(let target) = hold.goal { hold.images = renderLinkPreview(target) }
        linkHold = hold
    }

    /// Lange genug still: kurz tippen und die Vorschau zeigen, eine Stelle im PDF sobald ihre Bilder fertig sind, eine
    /// Seite im Internet gleich (sie lädt in ihrem Fenster). Bis zum Abheben radiert der Radierer dann nichts mehr
    private func linkHoldElapsed() {
        guard let hold = linkHold else { return }
        linkHold = nil
        linkPreviewTouch = true
        hideHoldRing()
        if #available(iOS 17.5, *), let feedback = holdFeedback as? UICanvasFeedbackGenerator {
            feedback.pathCompleted(at: hold.viewPoint)
        }
        let anchor = eraserCursor.isHidden ? hold.viewPoint : eraserCursor.center
        linkPresentation?.cancel()
        linkPresentation = nil
        let target: LinkTarget
        switch hold.goal {
        case .web(let url):
            // Gleich: Die Seite lädt in ihrem Fenster
            presentWebPreview(url, at: anchor)
            return
        case .place(let place):
            target = place
        }
        let images = hold.images ?? renderLinkPreview(target)
        // Öffnet sich inzwischen etwas anderes (eine Antwort, Teilen …) oder schließt sich, was offen war: keine Vorschau
        let host = topPresenter
        linkPresentation = Task { [weak self, weak host] in
            let content = await withTaskCancellationHandler { await images.value } onCancel: { images.cancel() }
            guard let content, !Task.isCancelled, let self, !self.detached, let host, self.topPresenter === host
            else { return }
            self.linkPresentation = nil
            self.presentLinkPreview(content, target: target, at: anchor)
        }
    }

    /// Eine Vorschau, deren Bilder noch nicht fertig sind, erscheint nicht mehr
    private func cancelLinkPresentation() {
        linkPresentation?.cancel()
        linkPresentation = nil
    }

    /// Der Radierer wartet nicht mehr: Kreis weg, Bilder der Vorschau verwerfen
    private func cancelLinkHold() {
        guard let hold = linkHold else { return }
        linkHold = nil
        for timer in hold.timers { timer.cancel() }
        hold.images?.cancel()
        hideHoldRing()
    }

    /// Die Berührung radiert doch (bewegt, oder vor der Vorschau abgehoben): von der Stelle, wo der Radierer aufsetzte,
    /// bis `end` (Scroll-Koordinaten). Ohne `end` (abgebrochen) radiert sie nichts
    private func endLinkHold(erasingTo end: CGPoint?) {
        guard let hold = linkHold else { return }
        cancelLinkHold()
        guard let end else { return }
        let z = canvas.zoomScale
        erase(at: CGPoint(x: hold.drawingPoint.x * z, y: hold.drawingPoint.y * z))
        erase(at: end)
    }

    /// Bilder der Zielseite und der nächsten samt Tinte (siehe LinkPreview.slices), im Hintergrund gezeichnet.
    /// Umgerechnet werden nur die Striche darauf; Abbrechen der Aufgabe lässt die restlichen Bilder weg
    private func renderLinkPreview(_ target: LinkTarget) -> Task<LinkPreviewImages?, Never> {
        let frames = layout.frames
        let slices = LinkPreview.slices(for: target, frames: frames)
        let area = slices.reduce(CGRect.null) { area, slice in
            let f = frames[slice.page]
            return area.union(CGRect(x: f.minX, y: f.minY + slice.top, width: f.width, height: slice.bottom - slice.top))
        }.applying(CGAffineTransform(scaleX: k, y: k))
        let ink = canvas.drawing.strokes.filter { $0.renderBounds.intersects(area) }
        let job = LinkPreviewJob(slices: slices, frames: frames, pdf: pdf,
                                 ink: PKDrawing(strokes: ink).transformed(using: toPage).strokes,
                                 pixelWidth: (LinkPreviewController.pageWidth(in: self) * traitCollection.displayScale).rounded())
        return Task.detached(priority: .userInitiated) { job.render() }
    }

    /// Zeigt die Vorschau einer Stelle im PDF (Zielseite und die nächste, mit Tinte)
    private func presentLinkPreview(_ content: LinkPreviewImages, target: LinkTarget, at point: CGPoint) {
        guard !content.images.isEmpty else { return }
        let preview = LinkPreviewController(content: content, targetY: (target.y ?? 0) - (content.slices.first?.top ?? 0))
        presentPreview(preview, size: LinkPreviewController.preferredSize(for: content, in: self),
                       background: LinkPreviewController.background, at: point)
    }

    /// Fenster mit der Seite im Internet, an derselben Stelle wie die Vorschau einer Stelle im PDF
    private func presentWebPreview(_ url: URL, at point: CGPoint) {
        presentPreview(WebPreviewController(url: url), size: WebPreviewController.preferredSize(in: self),
                       background: LinkPreviewController.background, at: point)
    }

    /// Am iPad als Popover am Radierer (darüber oder darunter), am iPhone als halbhohes Blatt. Antippen daneben schließt
    /// es. Ist schon eine Vorschau offen oder die Leinwand nicht zu sehen: nichts
    private func presentPreview(_ preview: UIViewController, size: CGSize, background: UIColor, at point: CGPoint) {
        guard linkPreview == nil, view.window != nil else { return }
        preview.modalPresentationStyle = .popover
        preview.preferredContentSize = size
        if let pop = preview.popoverPresentationController {
            pop.sourceView = view
            pop.sourceRect = CGRect(x: point.x - 14, y: point.y - 14, width: 28, height: 28)
            pop.permittedArrowDirections = [.up, .down]
            pop.backgroundColor = background
            let sheet = pop.adaptiveSheetPresentationController
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
        }
        linkPreview = preview
        presentOnTop(preview)
    }

    /// Schließt `base` samt allem, was darüber gezeigt wird (`base.dismiss` schlösse nur das Oberste darüber). Ist
    /// `base` nicht mehr gezeigt oder geht es (oder sein Gastgeber) schon zu, passiert nichts. Ein zweites dismiss am
    /// Gastgeber, während `base` noch wegfährt, nimmt UIKit als Schließen des Gastgebers selbst, bei der Karte also als
    /// Schließen des ganzen Editors: Im Simulator schloss 171 beim Löschen der Frage einer offenen Karte (debug/card,
    /// dann debug/delete) den Editor dreimal von drei, 180 mit dieser Sperre nie; reloadAskMarks kam dabei zweimal
    /// hierher (28.11.). Nach „Markierung löschen“ kam früher zudem das dismiss der Karte selbst
    static func dismissStack(from base: UIViewController, animated: Bool) {
        #if DEBUG
        let shownBy = base.presentingViewController
        NSLog("Asks-Debug: dismissStack %@: geht schon zu %@, Gastgeber %@ (zeigt sie %@, geht selbst zu %@)",
              "\(type(of: base))", base.isBeingDismissed ? "ja" : "nein",
              shownBy.map { "\(type(of: $0))" } ?? "keiner", shownBy?.presentedViewController === base ? "ja" : "nein",
              shownBy?.isBeingDismissed == true ? "ja" : "nein")
        #endif
        guard !base.isBeingDismissed, let host = base.presentingViewController, host.presentedViewController === base,
              !host.isBeingDismissed else { return }
        host.dismiss(animated: animated)
    }

    /// Kreis des Radierers (und der Ring darum, der sich bis zur Vorschau eines Links füllt) in der Größe des Radierers;
    /// die Mitte bleibt, wo sie ist
    private func sizeEraserCursor() {
        let r = eraserRadius, center = eraserCursor.center
        eraserCursor.bounds = CGRect(x: 0, y: 0, width: 2 * r, height: 2 * r)
        eraserCursor.center = center
        eraserCursor.layer.cornerRadius = r
        holdRing.path = UIBezierPath(arcCenter: CGPoint(x: r, y: r), radius: r + 5, startAngle: -.pi / 2,
                                     endAngle: 1.5 * .pi, clockwise: true).cgPath
    }

    private func setUpHoldRing() {
        sizeEraserCursor()
        holdRing.fillColor = nil
        holdRing.strokeColor = Palette.blue.cgColor
        holdRing.lineWidth = 2.5
        holdRing.lineCap = .round
        holdRing.strokeEnd = 0
        holdRing.isHidden = true
        eraserCursor.layer.addSublayer(holdRing)
    }

    private func showHoldRing(duration: TimeInterval) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        holdRing.isHidden = false
        holdRing.strokeEnd = 1
        CATransaction.commit()
        let fill = CABasicAnimation(keyPath: "strokeEnd")
        fill.fromValue = 0
        fill.toValue = 1
        fill.duration = duration
        holdRing.add(fill, forKey: "fill")
    }

    private func hideHoldRing() {
        holdRing.removeAnimation(forKey: "fill")
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        holdRing.isHidden = true
        holdRing.strokeEnd = 0
        CATransaction.commit()
    }
}

// MARK: Claude fragen: Frage mit dem Lasso markieren, Antwort an ihrer Markierung lesen

/// Ein Eintrag Claudes im Menü einer Auswahl: eilig, schnell oder gründlich (`effort` "fast", "quick", "thorough"), die
/// Art des Auftrags (`mode`, nil: Frage), der volle Titel (Bedienungshilfen), das Kürzel in der Liste und ein Symbol
/// (UIKits Menü)
fileprivate typealias AskMenuEntry = (effort: String, mode: String?, title: String, short: String, symbol: String)

/// Ask per Sprache (Wunsch 19.12.): die umkreiste Stelle, die Aufnahme und das Feld dazu, solange es offen ist
@MainActor
fileprivate final class VoiceSession {
    /// Das Lasso (Seitenpunkte); ein neues, während das Feld offen ist, wird die Stelle
    var lasso: LassoPath
    let input: VoiceInput
    let panel: VoicePanel
    /// Er hat gewählt: Das Letzte wird noch erkannt, dann geht es hinaus
    var sending = false

    init(lasso: LassoPath, input: VoiceInput, panel: VoicePanel) {
        self.lasso = lasso
        self.input = input
        self.panel = panel
    }
}

extension CanvasController: UIGestureRecognizerDelegate {
    /// Seitenstand dieses Dokuments jetzt (ms; 0 = nie Seiten geändert)
    private var currentPagesVersion: Int { store.documents.first { $0.id == doc.id }?.pagesVersion ?? 0 }

    /// Claudes Einträge vorn im Menü einer Lasso-Auswahl. Die Liste einer Auswahl zeigt sie alle auf einmal als Kürzel
    /// (Wunsch 27.11., Namen seit 6.12.). Seit 16.12. ist das Kürzel auch der Titel, so auch in UIKits Bearbeiten-Menü,
    /// falls die Liste einmal nicht passt (Mathias: „dass die Einträge im Menü … kürzer formuliert“); den vollen Namen
    /// lesen nur noch Bedienungshilfen (discoverabilityTitle). Nur, was im Dokument geht (Wunsch 6.12.: einfacher;
    /// vorher standen die übrigen ausgegraut da):
    /// - nur in einem Dokument, das der Helfer aus LaTeX setzt: Edit, Edit+ ändern die Quelle und räumen den Kommentar
    ///   weg („write“, schnell und gründlich), Suggestion, Suggestion+ lassen Text und Kommentar stehen und schreiben einen
    ///   grünen Ersetzungsvorschlag unter die Stelle („suggest“). Einen grünen Vorschlag übernimmt er mit einem Hakerl
    ///   daneben und Edit, verwirft ihn mit einem X und Edit (bis 245 eigene Einträge CLA „approve“ und CLX „discard“;
    ///   Server und Helfer kennen sie noch)
    /// - überall Annotate, Annotate+ (früher CS, „Claude schreiben lassen“: Die markierte Schrift ist ein Auftrag, Claude
    ///   schreibt ins Dokument; in LaTeX-Dokumenten als „annotate“, weil „write“ dort Edit ist; seit 19.12. nicht mehr in
    ///   Walters App) und Ask, Ask+ (fragen)
    /// - zu jedem Eintrag mit „+“ einer mit „−“ davor (Wunsch 9.12.: „zusätzlich zu den + Versionen auch − Versionen, die
    ///   schneller gehen“): Edit−, Suggestion−, Annotate−, Ask− (effort "fast"; was der Mac daraus macht, steht in
    ///   helfer.mjs bei DEFAULTS.fast). Ein Server ohne "fast" nimmt sie wie die Einträge ohne Zeichen
    /// Jede Gruppe ist ein eigener Abschnitt der Liste: Sie bricht nur zwischen den Gruppen um, die Stufen eines
    /// Auftrags bleiben beisammen
    private func askMenuItems(_ context: SelectionMenuContext) -> [UIMenuElement] {
        askGroups().map { group in
            UIMenu(title: "", options: .displayInline, children: group.map { entry in
                UIAction(title: entry.short, image: UIImage(systemName: entry.symbol),
                         identifier: InkCanvasView.shortTitleIdentifier(entry.short),
                         discoverabilityTitle: entry.title) { [weak self] _ in
                    if entry.mode == "space" {
                        self?.spaceBelowSelection(from: context)
                    } else if entry.mode == "undo" {
                        self?.undoLastEdit()
                    } else if entry.mode == "voice" {
                        self?.startVoice(from: context)
                    } else {
                        self?.askClaude(effort: entry.effort, mode: entry.mode, from: context)
                    }
                }
            })
        }
    }

    /// Die Einträge von askMenuItems, in Gruppen und in ihrer Reihenfolge: Ask−, Ask, Ask+ immer zuletzt, direkt vor
    /// der Schere. In LaTeX-Dokumenten vorn Typeset (die markierte Handschrift an dieser Stelle in die .tex setzen) und
    /// + Space (Platz unter der Auswahl schaffen; sonst zieht man dafür eine gerade Linie mit dem Lasso), Wunsch 6.12.
    /// Walters App (Edition.isWalter): Speak, Typeset, + Space, Edit, Edit+, Undo Edit, Ask, Ask+ (keine Suggestions und
    /// keine Stufe −). Annotate hatte er vom 6.12. (Mathias' Wahl „Überall, wie bei dir“) bis 19.12.: Dann wollte Mathias
    /// Walters nächstes Update wie seine App, nur ohne Funktionen, die er nicht braucht und die zu kompliziert sind („like
    /// the annotating feature“), und dann genauer: „I would not leave out voice, the countdown, and the talk mode for him.
    /// Just leave out the gray ink privacy and a note and a note plus and the minus versions.“ Claudes Tinte von früher
    /// bleibt und lässt sich weiter mit „Remove Claude's Notes“ löschen
    private func askGroups() -> [[AskMenuEntry]] {
        let latex = isLaTeXDocument
        let walter = Edition.isWalter
        /// Die Stufen eines Auftrags: − (eilig, nicht in Walters App), ohne Zeichen (schnell), + (gründlich). „−“ ist das
        /// Minuszeichen U+2212, so breit wie „+“
        func levels(_ mode: String?, _ title: String, _ short: String, _ symbol: String,
                    _ thoroughSymbol: String) -> [AskMenuEntry] {
            var list: [AskMenuEntry] = walter ? [] : [("fast", mode, "\(title) Quickly", "\(short)\u{2212}", "hare")]
            list.append(("quick", mode, title, short, symbol))
            list.append(("thorough", mode, "\(title) Thoroughly", "\(short)+", thoroughSymbol))
            return list
        }
        var groups: [[AskMenuEntry]] = []
        // Ask per Sprache (Wunsch 19.12.): das Mikrofon zuerst; es öffnet das Feld zum Sprechen (beginVoice). Seit
        // 19.12. abends auch in Walters App
        groups.append([("quick", "voice", "Ask Claude by Voice", InkCanvasView.voiceShortTitle, "mic.fill")])
        if latex {
            groups.append([
                ("quick", "typeset", "Typeset Handwriting into LaTeX", "Typeset", "text.badge.checkmark"),
                ("quick", "space", "Make Space Below", "+ Space", "arrow.up.and.down.text.horizontal"),
            ])
            groups.append(levels("write", "Edit LaTeX", "Edit", "doc.text", "doc.text.magnifyingglass"))
            // „Undo Edit“ (Wunsch 18.12.: „im Menü auch eine Edit rückgängig machen, Taste einfügen“): nimmt den Auftrag
            // an dieser Stelle zurück (sonst den letzten im Dokument). Nur, wenn es einen gibt. Seit 19.12. auch in
            // Walters App (dort ging zuerst nur ↶ in der Sprechblase)
            if undoCandidate(near: nil) != nil {
                groups.append([("quick", "undo", "Undo Last Edit", "Undo Edit", "arrow.uturn.backward")])
            }
            if !walter {
                groups.append(levels("suggest", "Write LaTeX Suggestion", "Suggestion", "text.badge.plus", "doc.richtext"))
            }
        }
        // Annotate nicht in Walters App (seit 19.12., siehe oben)
        if !walter {
            groups.append(levels(latex ? "annotate" : "write", "Let Claude Annotate", "Annotate", "pencil.line",
                                 "square.and.pencil"))
        }
        groups.append(levels(nil, "Ask Claude", "Ask", "questionmark.bubble", "text.bubble"))
        return groups
    }

    /// Der Auftrag, den „Undo Edit“ im Lasso-Menü zurücknimmt: unter den fertigen, die sich zurücknehmen lassen
    /// (Ask.canUndo), der neueste, dessen Stelle das Lasso (`area`, Seitenpunkte) berührt, sonst der neueste im Dokument
    private func undoCandidate(near area: CGRect?) -> Ask? {
        let list = sync.asks.asks(doc.id).filter { $0.canUndo && $0.isVisible }.sorted { $0.created > $1.created }
        guard let area, !layout.frames.isEmpty else { return list.first }
        let touched = list.first { ask in
            guard ask.anchor.page < layout.frames.count else { return false }
            let frame = layout.frames[ask.anchor.page]
            return ask.anchor.rect.offsetBy(dx: frame.minX, dy: frame.minY).insetBy(dx: -20, dy: -20).intersects(area)
        }
        return touched ?? list.first
    }

    /// „Undo Edit“ im Lasso-Menü: den Auftrag an dieser Stelle (sonst den letzten) zurücknehmen lassen und seine
    /// Sprechblase zeigen (dort steht „Undoing …“, danach was geschah)
    private func undoLastEdit() {
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        guard let ask = undoCandidate(near: lassoPath?.bounds) else {
            onFlashTimed("There is no edit to undo in this document", 2.5)
            return
        }
        let docID = doc.id, store = sync.asks
        Task { @MainActor [weak self] in
            if let problem = await store.undo(docID, ask.id) { self?.onFlashTimed(problem, 3) }
        }
        showAnswer(ask.id)
    }

    /// Rechteck des zuletzt gezogenen Lassos auf der Leinwand (nil: keins): Das Menü der Auswahl geht daneben auf. Dazu,
    /// ob die Tinte darunter noch dieselbe ist; sonst wurde die Auswahl verschoben oder dupliziert (ein kurzer Zug zählt
    /// nicht als Weg und lässt den alten stehen), und nur seine Größe taugt noch. Hat ein gerader Zug die Auswahl
    /// verschoben, das Lasso davor (nur seine Größe zählt). Einmal je geöffnetem Menü, nicht beim Schreiben
    private func lassoAreaOnCanvas() -> (rect: CGRect, unchanged: Bool)? {
        guard let path = lassoPath else {
            return movedLasso.map { (rect: pagesView.convert($0, to: canvas), unchanged: false) }
        }
        return (pagesView.convert(path.bounds, to: canvas), inkPrint(near: path.bounds) == path.inkPrint)
    }

    /// Ab hier zählt neu, was dazukommt oder wandert (selectionInkOnCanvas): Gerade gibt es keine Auswahl (zum Lasso
    /// gewechselt, ein Menü ohne Auswahl wie nur „Einsetzen“), gleich wird eine Kopie die Auswahl (Duplizieren in der
    /// Liste), oder die Zeichnung wurde ersetzt (setDrawing hebt die Auswahl auf). Sonst zählten eben geschriebene,
    /// fremde oder schon vorher kopierte Striche zur nächsten Auswahl. Ein Wert, kostet nichts
    private func rebaseLassoDrawing() {
        guard k > 0 else { return }
        lassoDrawing = (canvas.drawing, k)
    }

    /// Wo die Striche liegen, die seit dem letzten Lasso dazukamen oder sich bewegten, als Rechteck auf der Leinwand (nil:
    /// keine, oder noch kein Lasso). Nach Einsetzen, Duplizieren oder Verschieben ist das die Auswahl, egal ob PencilKit
    /// ihr Menü oben oder unten zeigt. Abdrücke wie bei strokesMoved, nur von Strichen nahe dem Sichtbaren (die Auswahl
    /// wurde eben angetippt): Unveränderte liegen in beiden Zeichnungen gleich, neue und verschobene fallen auf. Nur
    /// wenn ein Menü aufgeht und das Lasso nicht mehr passt
    private func selectionInkOnCanvas() -> CGRect? {
        guard let base = lassoDrawing, let area = changedInk(since: base, now: (canvas.drawing, k)) else { return nil }
        return pagesView.convert(area, to: canvas)
    }

    /// Rechteck (Seitenpunkte) der Striche nahe dem Sichtbaren, die in `now` dazukamen oder anders liegen als in `base`
    /// (nil: keine). Zeichnungen in Leinwandpunkten, je mit ihrem Maßstab `k`
    private func changedInk(since base: (drawing: PKDrawing, k: CGFloat),
                            now: (drawing: PKDrawing, k: CGFloat)) -> CGRect? {
        guard base.k > 0, now.k > 0 else { return nil }
        let visible = pagesView.convert(canvas.bounds, from: canvas)
        let seen = visible.insetBy(dx: -visible.width, dy: -visible.height)
        let nearBefore = seen.applying(CGAffineTransform(scaleX: base.k, y: base.k))
        let nearNow = seen.applying(CGAffineTransform(scaleX: now.k, y: now.k))
        var old: [StrokePrint: Int] = [:]
        for stroke in base.drawing.strokes where stroke.renderBounds.intersects(nearBefore) {
            if let p = Self.strokePrint(stroke, k: base.k) { old[p, default: 0] += 1 }
        }
        var area = CGRect.null
        for stroke in now.drawing.strokes where stroke.renderBounds.intersects(nearNow) {
            guard let p = Self.strokePrint(stroke, k: now.k) else { continue }
            if let n = old[p], n > 0 {
                old[p] = n - 1
            } else {
                area = area.union(stroke.renderBounds)
            }
        }
        guard !area.isNull, !area.isInfinite else { return nil }
        return area.applying(CGAffineTransform(scaleX: 1 / now.k, y: 1 / now.k))
    }

    /// Ein Weg des Lassos beginnt (auch Antippen): die Zeichnung merken, für ein ∞. Für ein ∞, über das noch nicht
    /// entschieden ist, ist das zugleich der Stand nach seinem Weg
    private func lassoBegan() {
        let start = (drawing: canvas.drawing, k: k)
        lassoStart = start
        for path in infinitiesWaiting where infinityNext[path] == nil { infinityNext[path] = start }
    }

    /// Weg des Lassos, sobald er fertig ist. Antippen (Menü öffnen, Auswahl aufheben) zählt nicht, dann bleibt der
    /// vorige Weg. Verschieben der Auswahl (eine Linie ohne Fläche) und Winziges löschen ihn: Er passte nicht mehr.
    /// Ein ∞ fragt Claude gleich (infinityDrawn). Gemessen auf dem Bildschirm, also gleich in jeder Zoomstufe
    private func lassoEnded(_ raw: [CGPoint]) {
        lastLassoEnd = Date()
        let start = lassoStart
        lassoStart = nil
        guard k > 0 else { return }
        let s = k * canvas.zoomScale
        let points = LassoGeometry.simplified(raw, minStep: 2 / s)
        #if DEBUG
        // Wann PencilKit eine verschobene Auswahl übernimmt (vor oder nach dem Ende des Wegs), zeigt der Vergleich mit
        // „Zeichnung geändert (Lasso)“
        NSLog("Asks-Debug: Lasso-Weg zu Ende, %ld Punkte, Fläche %.0f pt²", points.count,
              Double(LassoGeometry.area(points) * s * s))
        #endif
        guard points.count >= 8 else { return }
        lassoPaths += 1
        // ∞: vor der Flächenprüfung, denn die beiden Schleifen eines ∞ heben sich dort auf. Nicht, solange das Feld zum
        // Sprechen offen ist (dort zeigt ein Lasso nur die Stelle)
        if voice == nil, let match = InfinityGesture.detect(raw, scale: s) {
            lassoPath = nil
            lastInfinity = lassoPaths
            infinitiesWaiting.insert(lassoPaths)
            let before = start ?? (drawing: canvas.drawing, k: k)
            infinityDrawn(PendingInfinity(match: match, before: before.drawing, k: before.k, path: lassoPaths,
                                          ended: Date(), toolUses: toolUses))
            return
        }
        // Ein anderer Weg nach einem ∞: PencilKits Menü wieder wie sonst
        canvas.menuBlockedUntil = .distantPast
        // Gerade Linie in einem LaTeX-Dokument: nach unten Platz schaffen, in einer Lücke nach oben sie verkleinern (Wunsch
        // 6.12.). Ob der Weg nicht doch eine Auswahl verschoben hat, zeigt sich erst, wenn PencilKit fertig ist; sonst
        // geht es weiter wie bei jedem kurzen Weg (es gibt danach keine Auswahl)
        if !viewOnly, doc.kind == .pdf, isLaTeXDocument, let line = GapLine.detect(points, scale: s) {
            let before = start ?? (drawing: canvas.drawing, k: k)
            let ended = Date()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                self?.gapLineSettled(line, before: before, ended: ended)
            }
        }
        guard LassoGeometry.area(points) * s * s >= 400 else {
            // Begann der Zug im Lasso, hat er dessen Auswahl verschoben: Für die Liste daneben taugt noch seine Größe
            if let old = lassoPath, old.bounds.insetBy(dx: -8 / s, dy: -8 / s).contains(points[0]) {
                movedLasso = old.bounds
            }
            lassoPath = nil
            // Ab dem Beginn dieses Wegs zählt neu, was wandert oder dazukommt (selectionInkOnCanvas): Ein kurzer Weg
            // wählt etwas Kleines neu aus (dazu gehört nichts von früher) oder verschiebt die Auswahl (das legt
            // PencilKit erst nach dem Abheben ab und zählt so mit). Außer er begann auf Strichen, die seit dem Lasso
            // dazukamen oder wanderten: Dann zog er diese Auswahl weiter, und sie bleibt neu, auch wenn Rückgängig das
            // Ziehen zurücknimmt
            if let start {
                let moved = lassoDrawing.flatMap { changedInk(since: $0, now: start) }
                if !(moved?.insetBy(dx: -8 / s, dy: -8 / s).contains(points[0]) ?? false) { lassoDrawing = start }
            }
            return
        }
        let box = LassoGeometry.bounds(points)
        let newLasso = LassoPath(points: points, bounds: box, inkPrint: inkPrint(near: box))
        lassoPath = newLasso
        lassoDrawing = (canvas.drawing, k)
        movedLasso = nil
        // Die Liste einer früheren Auswahl taugt nicht mehr als Schätzung, wo die Auswahl liegt (außer der Weg begann auf
        // ihr und hat sie nur verschoben)
        canvas.forgetSelection(unlessStartingAt: pagesView.convert(points[0], to: canvas))
        // Das Feld zum Sprechen ist offen: Das neue Lasso ist jetzt die Stelle (kein Menü)
        if let session = voice { return retargetVoice(session, newLasso) }
        // Gleich das Menü der neuen Auswahl, ohne Antippen (Wunsch 9.12.)
        openMenuAfterLasso(path: lassoPaths, start: start)
    }

    /// Wunsch 9.12. („dass sich nach dem Markieren mit Lasso gleich das Menü öffnet, das mich auswählen lässt, was ich
    /// damit tun will“): Nach einem Lasso um Striche geht das Menü der Auswahl von selbst auf, wie nach dem Antippen der
    /// Auswahl (InkCanvasView.openSelectionMenu). Erst wenn PencilKit fertig ist und die Auswahl steht: kurz nach dem
    /// Ende des Wegs, sonst noch einmal etwas später, bis gut eine Sekunde danach. Nicht, wenn inzwischen ein neuer Weg
    /// begann oder endete, das Werkzeug wechselte, ein Fenster darüber liegt (etwa eine Antwort), schon eine Liste offen
    /// ist, nach einem ∞, im Nur-Sehen-Modus, wenn das Lasso keine Striche umschließt, oder wenn der Weg eine Auswahl
    /// verschoben hat (er begann auf ihr; ein Zug mit etwas Bogen hat auch eine Fläche): Dann liegt Tinte anders als beim
    /// Aufsetzen (`start`, siehe strokesMoved) oder unter dem Lasso anders als bei seinem Ende (inkPrint). `path`: der
    /// Weg (lassoPaths), `attempt`: der wievielte Versuch
    private func openMenuAfterLasso(path: Int, start: (drawing: PKDrawing, k: CGFloat)?, attempt: Int = 0) {
        let delays: [TimeInterval] = [0.12, 0.15, 0.25, 0.4, 0.4]
        DispatchQueue.main.asyncAfter(deadline: .now() + delays[attempt]) { [weak self] in
            guard let self, !self.left, !self.detached, !self.viewOnly, self.k > 0, path == self.lassoPaths,
                  let lasso = self.lassoPath, self.canvas.tool is PKLassoTool, self.presentedViewController == nil,
                  !self.canvas.isShowingSelectionPanel, Date() >= self.canvas.menuBlockedUntil
            else { return }
            func again(_ why: String) {
                guard attempt + 1 < delays.count else {
                    #if DEBUG
                    NSLog("Asks-Debug: Menü nach dem Lasso: aufgegeben (%@)", why)
                    #endif
                    return
                }
                self.openMenuAfterLasso(path: path, start: start, attempt: attempt + 1)
            }
            // Ein neuer Weg (oder Antippen) läuft, oder PencilKit meldet sein Werkzeug noch: etwas später
            if self.lassoTracker.isTracking || self.usingTool { return again("Werkzeug noch beschäftigt") }
            if self.inkPrint(near: lasso.bounds) != lasso.inkPrint
                || start.map({ Self.strokesMoved(before: $0.drawing, kBefore: $0.k, now: self.canvas.drawing, k: self.k) })
                    == true {
                #if DEBUG
                NSLog("Asks-Debug: Menü nach dem Lasso: keins, der Weg hat Striche verschoben")
                #endif
                return
            }
            guard !self.strokesInLasso(lasso, self.canvas.drawing.strokes).isEmpty else {
                #if DEBUG
                NSLog("Asks-Debug: Menü nach dem Lasso: keine Striche im Lasso, Liste ohne Striche")
                #endif
                // Wunsch 19.12.: um eine leere Stelle oder nur gedruckten Text eine kurze Liste (Sprechen, Ask)
                self.showSpotList(lasso)
                return
            }
            // Mitte oben des Lassos: Dort zeigt PencilKit das Menü der Auswahl auch nach dem Antippen
            let top = self.pagesView.convert(CGPoint(x: lasso.bounds.midX, y: lasso.bounds.minY), to: self.canvas)
            #if DEBUG
            NSLog("Asks-Debug: Menü nach dem Lasso: Versuch %ld, %.2f s nach dem Weg", attempt + 1,
                  Date().timeIntervalSince(self.lastLassoEnd))
            #endif
            self.canvas.openSelectionMenu(at: top) { [weak self] opened in
                guard let self, !opened, path == self.lassoPaths else { return }
                again("PencilKit ohne Auswahl")
            }
        }
    }

    /// Kennzahl der Tinte, die `box` (Seitenpunkte) berührt, in Seitenpunkten gerechnet (übersteht Drehen). Mit der
    /// Verschiebung der transform: Zieht PencilKit eine Auswahl mit, ändert es sie, auch wenn renderBounds das nicht
    /// zeigen sollte (siehe StrokePrint). Und mit der Zahl aller Striche: Eingesetzt oder dupliziert (auch weit weg)
    /// ist die Auswahl danach das Neue, nicht mehr, was dieses Lasso umschließt
    private func inkPrint(near box: CGRect) -> Int {
        guard k > 0 else { return 0 }
        let area = box.applying(CGAffineTransform(scaleX: k, y: k))
        let strokes = canvas.drawing.strokes
        var h = Hasher()
        h.combine(strokes.count)
        for stroke in strokes where stroke.renderBounds.intersects(area) {
            let b = stroke.renderBounds
            for v in [b.minX, b.minY, b.maxX, b.maxY] { h.combine(Int((v / k * 4).rounded())) }
            h.combine((stroke.transform.tx / k * 4).rounded())
            h.combine((stroke.transform.ty / k * 4).rounded())
            h.combine(stroke.path.count)
        }
        return h.finalize()
    }

    /// Die markierte Frage an Claude: Striche im Lasso, ihre Stelle, zwei Bilder (nur die Frage; die ganze Seite mit
    /// der Frage hervorgehoben). Die Markierung erscheint, sobald die Bilder fertig sind; hochgeladen wird gleich
    /// danach (ohne Netz später)
    private func askClaude(effort: String, mode: String? = nil, from menu: SelectionMenuContext) {
        guard k > 0, !viewOnly else { return }
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        // Der zuletzt gezogene Weg gehört zu dieser Auswahl: Die Tinte darunter ist unverändert (nichts verschoben,
        // dupliziert oder eingefügt), und PencilKit zeigt sein Menü in seiner Nähe
        let source = menu.space.map { pagesView.convert(menu.sourcePoint, from: $0) }
        #if DEBUG
        NSLog("Claude fragen: Menü bei %@, Lasso %@", source.map { "\($0)" } ?? "nil",
              lassoPath.map { "\($0.bounds)" } ?? "nil")
        #endif
        guard let lasso = lassoPath, inkPrint(near: lasso.bounds) == lasso.inkPrint,
              source.map({ lasso.bounds.insetBy(dx: -120, dy: -120).contains($0) }) ?? true
        else {
            onFlashTimed("Please circle the question with the lasso again", 2.5)
            return
        }
        sendAsk(lasso, effort: effort, mode: mode)
    }

    /// Die Striche aus `strokes` (Leinwandpunkte), die zu `lasso` (Seitenpunkte) gehören: die mindestens zur Hälfte darin
    /// liegen, sonst die, deren Mitte darin liegt
    private func strokesInLasso(_ lasso: LassoPath, _ strokes: [PKStroke]) -> [PKStroke] {
        guard k > 0 else { return [] }
        let toCanvas = CGAffineTransform(scaleX: k, y: k)
        let polygon = lasso.points.map { $0.applying(toCanvas) }
        let area = lasso.bounds.applying(toCanvas)
        let near = strokes.filter { $0.renderBounds.intersects(area) }
        let picked = near.filter { LassoGeometry.mostlyInside($0, polygon) }
        if !picked.isEmpty { return picked }
        return near.filter { LassoGeometry.contains(polygon, CGPoint(x: $0.renderBounds.midX, y: $0.renderBounds.midY)) }
    }

    /// Die Frage (der Auftrag) zu den Strichen in `lasso` (Seitenpunkte), nach askClaude oder vom Knopf „Typeset“ an einer
    /// Lücke (`gap`: deren Kennung; dann ist das Lasso die Lücke selbst)
    private func sendAsk(_ lasso: LassoPath, effort: String, mode: String?, gap: String? = nil) {
        guard k > 0, !viewOnly else { return }
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        let toCanvas = CGAffineTransform(scaleX: k, y: k)
        let strokes = canvas.drawing.strokes
        let picked = strokesInLasso(lasso, strokes)
        guard !picked.isEmpty else {
            onFlashTimed("There is no writing in the lasso", 2)
            return
        }
        let ink = PKDrawing(strokes: picked).transformed(using: toPage)
        let rect = ink.bounds
        guard !layout.frames.isEmpty, !rect.isNull, !rect.isEmpty else { return }
        // Seite der Frage, Stelle relativ zu ihr
        let page = layout.page(at: rect.midY)
        let frame = layout.frames[page]
        let pageRect = CGRect(origin: .zero, size: frame.size)
        var local = rect.offsetBy(dx: -frame.minX, dy: -frame.minY).intersection(pageRect)
        if local.isNull || local.isEmpty {
            let x = min(max(rect.minX - frame.minX, 0), frame.width), y = min(max(rect.minY - frame.minY, 0), frame.height)
            local = CGRect(x: x, y: y, width: 1, height: 1)
        }
        let lassoOnPage = lasso.points.map { CGPoint(x: $0.x - frame.minX, y: $0.y - frame.minY) }
        // Für die Bilder nur die Striche der Seite und der Seiten um sie (nicht die ganze Zeichnung umrechnen)
        let span = PageExport.contextSpan(around: page, count: layout.frames.count, effort: effort)
        let spanArea = layout.frames[span.lowerBound].union(layout.frames[span.upperBound]).applying(toCanvas)
        let snap = PageExport(frames: layout.frames, pdf: pdf,
                              ink: PKDrawing(strokes: strokes.filter { $0.renderBounds.intersects(spanArea) })
                                  .transformed(using: toPage))
        // Notizen von Claude: die der Seite der Frage für ihr Bild, die der Seiten um sie für die Seiten dazu (fehlt
        // einer der gesetzte Text, wird darauf gewartet; die Markierung wartet nur auf die Seite der Frage)
        let pageNotes = settledNotes(pages: page...page), spanNotes = settledNotes(pages: span)
        var ask = Ask(id: UUID().uuidString, status: "local",
                      anchor: AskAnchor(page: page, x: Double(local.minX), y: Double(local.minY),
                                        w: Double(local.width), h: Double(local.height)),
                      pv: currentPagesVersion, effort: effort, created: Date().timeIntervalSince1970,
                      from: isPad ? "iPad" : "iPhone", mode: mode)
        // Typeset: die Lücke, in der die Handschrift steht (der Mac schließt sie danach)
        if mode == "typeset" { ask.luecke = gap ?? gapID(containing: rect) }
        lassoPath = nil
        movedLasso = nil
        // Auswahl aufheben, sobald das Menü weg ist
        DispatchQueue.main.async { [weak self] in self?.endLassoSelection() }

        let folder = sync.asks.imageFolder(doc.id, ask.id)
        let box = UncheckedBox(ink)
        let asks = sync.asks, id = doc.id
        // Hinweise auch, wenn diese Leinwand inzwischen zu ist (Tab gewechselt)
        let flash = onFlashTimed
        Task {
            // Auch wenn die App gleich in den Hintergrund geht: erst fertig vorbereiten
            let background = BackgroundWork("Frage an Claude vorbereiten")
            defer { background.end() }
            var e = snap
            e.notes = await pageNotes()
            let export = e
            do {
                try await PageExport.run {
                    let question = PageExport.questionPNG(box.value, region: rect)
                    let pageImage = export.askPageJPEG(page: page, lasso: lassoOnPage)
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    try question.write(to: folder.appendingPathComponent("question.png"), options: .atomic)
                    try pageImage.write(to: folder.appendingPathComponent("page.jpg"), options: .atomic)
                }
                // Die Markierung gleich; hinauf geht die Frage, sobald die Seiten um sie fertig sind
                asks.add(id, ask, preparing: true)
                let what = mode == "suggest" ? "Suggestion request"
                    : mode == "typeset" ? "Typeset request"
                    : mode == "write" && isLaTeXDocument ? "Edit request"
                    : mode == "write" || mode == "annotate" ? "Annotation request" : "Question"
                let level = effort == "thorough" ? " (thorough)" : effort == "fast" ? " (fast)" : ""
                flash("\(what) sent to Claude\(level)", 2)
            } catch {
                flash("Could not prepare the question: \(error.localizedDescription)", 3)
                return
            }
            e.notes = await spanNotes()
            await PageExport.writeContext(e, span: span, question: page, pv: ask.pv, effort: effort, to: folder)
            asks.prepared(id, ask.id)
        }
    }

    // MARK: ∞ mit dem Lasso: Claude erklärt die Stelle (schnell)

    /// Gleich nach dem ∞: aufleuchten und kurz tippen (Pencil Pro, iPhone), PencilKits Menü sperren. Ob der Weg eine
    /// Auswahl verschoben hat, zeigt sich erst, wenn PencilKit fertig ist (wie bei Strichen bis 0,5 s nach dem Ende des
    /// Werkzeugs, siehe toolBusy); erst dann fällt seine Auswahl weg und geht die Frage hinaus
    private func infinityDrawn(_ pending: PendingInfinity) {
        let glow = pending.match.bounds.insetBy(dx: -4, dy: -4)
        askOverlay.flash(glow)
        if #available(iOS 17.5, *), let feedback = holdFeedback as? UICanvasFeedbackGenerator {
            feedback.pathCompleted(at: view.convert(CGPoint(x: glow.midX, y: glow.midY), from: pagesView))
        }
        // Bis zur Entscheidung (höchstens gut 2 s): Antippen der Auswahl öffnet kein Menü
        canvas.menuBlockedUntil = Date().addingTimeInterval(3)
        // Ohne weak: Auch wenn der Tab inzwischen wechselt, geht die Frage nach Aufleuchten und Tippen nicht verloren
        // (die Leinwand bleibt dafür höchstens gut 2 s länger da)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.infinitySettled(pending) }
    }

    /// PencilKit ist fertig. Hat der Weg Striche verschoben (er begann in einer Auswahl und zog sie mit), nimmt die App
    /// das zurück, wenn es geht (undoInfinityMove; nicht nach einem neuen Weg); sonst nur ein Hinweis. Dann fällt
    /// PencilKits Auswahl weg, außer ein neuer Weg des Lassos hat inzwischen begonnen (der bleibt ungestört), und die
    /// Frage geht hinaus. Gespiegelt und an Abläufen geprüft in test/unendlich/entscheidung.js (mit strokesMoved)
    private func infinitySettled(_ pending: PendingInfinity) {
        let late = Date().timeIntervalSince(pending.ended) >= 2
        // Liegt der Pencil (am iPhone der Finger) noch, zeigt erst das Abheben, ob es ein neuer Weg ist oder nur ein
        // Antippen der Auswahl (das kein Menü öffnen soll). Liegt er nach 2 s noch, gilt er als neuer Weg
        let newPath = lassoPaths != pending.path || (late && lassoTracker.isTracking)
        // Eben noch ein Weg oder Antippen, oder PencilKit meldet sein Werkzeug noch: warten, höchstens 2 s nach dem ∞
        if !newPath, !late,
           lassoTracker.isTracking || toolBusy || Date().timeIntervalSince(lastLassoEnd) < 0.5 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.infinitySettled(pending) }
            return
        }
        // Verschoben hat das ∞ nur, was beim nächsten Aufsetzen (oder vor fremden Änderungen) schon anders lag: Was
        // ein späterer Weg verschiebt, meldet dessen eigenes ∞
        infinitiesWaiting.remove(pending.path)
        let after = infinityNext.removeValue(forKey: pending.path) ?? (drawing: canvas.drawing, k: k)
        // Wartet ein neueres ∞ noch, bleibt sein Menü gesperrt
        let newest = pending.path == lastInfinity
        let match = pending.match
        #if DEBUG
        NSLog("Asks-Debug: ∞ entschieden, seither %ld Werkzeug(e), gerade %@, Striche vorher %@ / nachher %@",
              toolUses - pending.toolUses, toolBusy ? "beschäftigt" : "frei", Self.strokesForLog(pending.before),
              Self.strokesForLog(after.drawing))
        #endif
        if Self.strokesMoved(before: pending.before, kBefore: pending.k, now: after.drawing, k: after.k) {
            // nil: nicht versucht
            let undone = newPath ? nil : undoInfinityMove(pending)
            if undone == true {
                Log.ink.info("Lasso-∞ verschob Striche: zurückgenommen")
                // Danach einmal die Tinte neu aufbauen (im Simulator blieb die Seite nach einem gelungenen
                // Zurücknehmen manchmal leer). Nicht nach einem misslungenen: Das stellt undoInfinityMove mit
                // Wiederholen gleich wieder her
                redrawAfterInfinity(path: pending.path)
            } else {
                if newest { canvas.menuBlockedUntil = .distantPast }
                Log.ink.info("Lasso-∞ verschob Striche: keine Frage")
                // „Rückgängig“ nur, wenn es das Verschieben träfe: nicht schon vergeblich versucht, seither kein
                // Werkzeug, und es gibt noch Rückgängig (fremde Striche räumen es ab, applyPending)
                let back = undone == nil && toolUses == pending.toolUses && canvas.undoManager?.canUndo == true
                    ? "undo" : "move it back"
                onFlashTimed("∞ moved the selection – \(back), then deselect", 3)
                return
            }
        }
        Log.ink.info("Lasso-∞: \(match.summary, privacy: .public)")
        if newPath {
            if newest { canvas.menuBlockedUntil = .distantPast }
        } else {
            // Ein Antippen gleich danach öffnet noch kein Menü. Nach dem Zurücknehmen ist die Auswahl schon weg; dann
            // zählt das Lasso hiermit ab der zurückgeschobenen Zeichnung (rebaseLassoDrawing in applyTool)
            canvas.menuBlockedUntil = Date().addingTimeInterval(0.3)
            endLassoSelection()
        }
        askMeaning(match)
    }

    /// Hat ein Weg des Lassos Striche verschoben (er begann in einer Auswahl)? Dann fehlt ein Strich von vorher, und
    /// ein gleicher (gleich geformt, gleich viele Punkte) kam an anderer Stelle dazu. Nur gelöscht (Radierer, Rückgängig,
    /// ein anderes Gerät) oder nur dazugekommen zählt nicht. Über alle Striche: Eine verschobene Auswahl kann weit weg
    /// vom ∞ liegen. Zeichnungen in Leinwandpunkten, je mit ihrem Maßstab `k`
    private static func strokesMoved(before: PKDrawing, kBefore: CGFloat, now: PKDrawing, k: CGFloat) -> Bool {
        let old = strokePrints(before, k: kBefore), new = strokePrints(now, k: k)
        var gone = Set<[CGFloat]>()
        for (p, n) in old where (new[p] ?? 0) < n { gone.insert(p.shape) }
        guard !gone.isEmpty else { return false }
        return new.contains { p, n in (old[p] ?? 0) < n && gone.contains(p.shape) }
    }

    /// Abdruck eines Strichs für strokesMoved: wo sein erster Punkt liegt und wie weit es von dort bis zum letzten ist,
    /// in ¼ Seitenpunkten, und die Zahl der Punkte. Aus den Punkten samt transform, nicht aus renderBounds: Im Simulator
    /// mit iOS 27 erkannte der Vergleich über renderBounds nicht, dass ein ∞ die Auswahl mitgezogen hatte (27.11.).
    /// Gerundet, aber nie in Int umgewandelt
    private struct StrokePrint: Hashable {
        let x: CGFloat, y: CGFloat, dx: CGFloat, dy: CGFloat
        let points: Int
        /// Ohne die Lage: bleibt gleich, wenn der Strich nur verschoben wurde
        var shape: [CGFloat] { [dx, dy, CGFloat(points)] }
    }

    /// Abdruck eines Strichs in Seitenpunkten wie inkPrint (`k` > 0); nil für einen Strich ohne Punkte
    private static func strokePrint(_ stroke: PKStroke, k: CGFloat) -> StrokePrint? {
        func q(_ v: CGFloat) -> CGFloat { (v / k * 4).rounded() }
        guard let first = stroke.path.first?.location.applying(stroke.transform),
              let last = stroke.path.last?.location.applying(stroke.transform) else { return nil }
        return StrokePrint(x: q(first.x), y: q(first.y), dx: q(last.x - first.x), dy: q(last.y - first.y),
                           points: stroke.path.count)
    }

    /// Wie oft jeder Abdruck vorkommt (StrokePrint), in Seitenpunkten wie inkPrint. Striche ohne Punkte zählen nicht
    private static func strokePrints(_ drawing: PKDrawing, k: CGFloat) -> [StrokePrint: Int] {
        guard k > 0 else { return [:] }
        var prints: [StrokePrint: Int] = [:]
        for stroke in drawing.strokes {
            if let p = strokePrint(stroke, k: k) { prints[p, default: 0] += 1 }
        }
        return prints
    }

    /// Nimmt zurück, was ein ∞ mit dem Lasso mitgezogen hat: PencilKits Verschieben ist dann das Letzte, was Rückgängig
    /// kennt (kein neuer Weg, seit dem ∞ kein Werkzeug begonnen; fremde Änderungen räumen Rückgängig ab). Nie während
    /// ein Werkzeug arbeitet (nach 2 s entscheidet infinitySettled auch dann): Ein Strich unterwegs ginge verloren.
    /// Gilt nur, wenn danach alles wieder wie beim Aufsetzen des ∞ liegt; sonst wird es wiederholt, und nichts ist
    /// verloren (false). nil: nicht versucht. Zählt wie das Rückgängig der Leiste als eigene Änderung und geht so an die
    /// anderen Geräte
    private func undoInfinityMove(_ pending: PendingInfinity) -> Bool? {
        guard !toolBusy, toolUses == pending.toolUses, let undo = canvas.undoManager, undo.canUndo else { return nil }
        toolUsedSinceSave = true
        // Erst die Auswahl aufheben, dann Rückgängig: So nimmt PencilKit zurück wie ohne Auswahl. Umgekehrt lief der
        // Abbau der Auswahl vielleicht mitten in sein Neuzeichnen: Im Simulator mit iOS 27 blieb die Seite einmal leer
        // (27.11.), belegt ist diese Ursache nicht. Auch in dieser Reihenfolge blieb sie leer (180, 28.11.), darum
        // zeichnet infinitySettled danach neu (redrawAfterInfinity). Das Aufheben kommt nicht in Rückgängig; geht das
        // Zurücknehmen nicht, bleibt die Auswahl trotzdem aufgehoben
        endLassoSelection()
        undo.undo()
        if Self.strokePrints(canvas.drawing, k: k) == Self.strokePrints(pending.before, k: pending.k) { return true }
        #if DEBUG
        NSLog("Asks-Debug: ∞ zurücknehmen ging nicht, wiederholt (%@)", Self.strokesForLog(canvas.drawing))
        #endif
        if undo.canRedo { undo.redo() }
        return false
    }

    #if DEBUG
    /// Fürs Protokoll: die ersten drei Striche mit Punktzahl, erstem Punkt, renderBounds und Verschiebung der transform
    private static func strokesForLog(_ drawing: PKDrawing) -> String {
        let shown = drawing.strokes.prefix(3).map { stroke -> String in
            let first = stroke.path.first.map { "\($0.location)" } ?? "keiner"
            return "[\(stroke.path.count) Punkte, erster \(first), rb \(stroke.renderBounds), "
                + "tf \(stroke.transform.tx), \(stroke.transform.ty)]"
        }
        let more = drawing.strokes.count > 3 ? " … (\(drawing.strokes.count) Striche)" : ""
        return shown.joined(separator: " ") + more
    }
    #endif

    /// „Was bedeutet das?“ zur Stelle unter dem ∞: eine schnelle Frage wie mit „Claude fragen“. Die Frage steht
    /// gedruckt im Bild der Stelle (Server und Helfer reichen nur die Bilder weiter), und das ist ein JPEG: Mit einem
    /// Scan als Hintergrund würde ein PNG zu groß für den Server
    private func askMeaning(_ match: InfinityMatch) {
        guard k > 0, !layout.frames.isEmpty else { return }
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        let page = layout.page(at: match.bounds.midY)
        let frame = layout.frames[page]
        guard let spot = InfinityGesture.spot(match.bounds, frame: frame) else {
            onFlashTimed("The ∞ is not on a page", 2)
            return
        }
        let toCanvas = CGAffineTransform(scaleX: k, y: k)
        let strokes = canvas.drawing.strokes
        let spotArea = spot.offsetBy(dx: frame.minX, dy: frame.minY).applying(toCanvas)
        // Im Notizbuch muss unter dem ∞ etwas geschrieben sein; im PDF steht dort meist Gedrucktes
        guard pdf != nil || strokes.contains(where: { $0.renderBounds.intersects(spotArea) }) else {
            onFlashTimed("There is nothing under the ∞", 2)
            return
        }
        let context = InfinityGesture.context(around: spot, pageSize: frame.size)
        // Auf dem Bild der ganzen Seite ist die Stelle umrandet wie sonst die Frage
        let outline = [CGPoint(x: spot.minX - 2, y: spot.minY - 2), CGPoint(x: spot.maxX + 2, y: spot.minY - 2),
                       CGPoint(x: spot.maxX + 2, y: spot.maxY + 2), CGPoint(x: spot.minX - 2, y: spot.maxY + 2)]
        // Für die Bilder nur die Striche dieser Seite und der Seiten um sie (nicht die ganze Zeichnung umrechnen)
        let span = PageExport.contextSpan(around: page, count: layout.frames.count, effort: "quick")
        let spanArea = layout.frames[span.lowerBound].union(layout.frames[span.upperBound]).applying(toCanvas)
        let snap = PageExport(frames: layout.frames, pdf: pdf,
                              ink: PKDrawing(strokes: strokes.filter { $0.renderBounds.intersects(spanArea) })
                                  .transformed(using: toPage))
        let pageNotes = settledNotes(pages: page...page), spanNotes = settledNotes(pages: span)
        let ask = Ask(id: UUID().uuidString, status: "local",
                      anchor: AskAnchor(page: page, x: Double(spot.minX), y: Double(spot.minY),
                                        w: Double(spot.width), h: Double(spot.height)),
                      pv: currentPagesVersion, effort: "quick", created: Date().timeIntervalSince1970,
                      from: isPad ? "iPad" : "iPhone")
        let folder = sync.asks.imageFolder(doc.id, ask.id)
        let asks = sync.asks, id = doc.id
        // Hinweise auch, wenn diese Leinwand inzwischen zu ist (Tab gewechselt)
        let flash = onFlashTimed
        Task {
            let background = BackgroundWork("Frage an Claude vorbereiten")
            defer { background.end() }
            var e = snap
            e.notes = await pageNotes()
            let export = e
            do {
                try await PageExport.run {
                    let question = export.meaningJPEG(page: page, spot: spot, context: context,
                                                      caption: InfinityGesture.question)
                    let pageImage = export.askPageJPEG(page: page, lasso: outline)
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    try question.write(to: folder.appendingPathComponent("question.jpg"), options: .atomic)
                    try pageImage.write(to: folder.appendingPathComponent("page.jpg"), options: .atomic)
                }
                asks.add(id, ask, preparing: true)
                flash("∞ – Claude explains this spot", 2)
            } catch {
                flash("Could not prepare the question: \(error.localizedDescription)", 3)
                return
            }
            e.notes = await spanNotes()
            await PageExport.writeContext(e, span: span, question: page, pv: ask.pv, effort: "quick", to: folder)
            asks.prepared(id, ask.id)
        }
    }

    // MARK: Ask per Sprache (Wunsch 19.12.)

    /// Die Frage an eine umkreiste Stelle ohne Worte (Ask in der Liste ohne Striche), wie beim ∞ für das ganze Lasso
    private static let spotQuestion = "Was bedeutet die Stelle im pinken Rahmen? Erkläre sie im Zusammenhang der Seite."

    /// „Speak“ in der Liste einer Auswahl: das Feld zum Sprechen für das Lasso dieser Auswahl
    private func startVoice(from menu: SelectionMenuContext) {
        let source = menu.space.map { pagesView.convert(menu.sourcePoint, from: $0) }
        guard let lasso = lassoPath, inkPrint(near: lasso.bounds) == lasso.inkPrint,
              source.map({ lasso.bounds.insetBy(dx: -120, dy: -120).contains($0) }) ?? true
        else {
            onFlashTimed("Please circle the spot with the lasso again", 2.5)
            return
        }
        beginVoice(lasso)
    }

    /// Wunsch 19.12. („is there a way to also lasso an empty spot (or with just the pdf's text)“): Ein Lasso ohne
    /// Striche öffnet eine kurze Liste: Speak (das Feld zum Sprechen) und Ask−, Ask, Ask+ (Claude erklärt die Stelle wie
    /// beim ∞; in Walters App ohne Ask−). Die Stelle bleibt umrandet, solange die Liste offen ist. Seit 19.12. abends auch
    /// in Walters App
    private func showSpotList(_ lasso: LassoPath) {
        guard voice == nil, k > 0, !layout.frames.isEmpty else { return }
        let frame = layout.frames[layout.page(at: lasso.bounds.midY)]
        guard InfinityGesture.spot(lasso.bounds, frame: frame) != nil else { return }
        let speak = UIAction(title: InkCanvasView.voiceShortTitle, image: UIImage(systemName: "mic.fill"),
                             identifier: InkCanvasView.shortTitleIdentifier(InkCanvasView.voiceShortTitle),
                             discoverabilityTitle: "Ask Claude by Voice") { [weak self] _ in self?.beginVoice(lasso) }
        let ask = (askGroups().last ?? []).filter { $0.mode == nil }.map { entry in
            UIAction(title: entry.short, image: UIImage(systemName: entry.symbol),
                     identifier: InkCanvasView.shortTitleIdentifier(entry.short),
                     discoverabilityTitle: entry.title) { [weak self] _ in
                self?.sendSpotAsk(lasso, said: nil, effort: entry.effort, mode: nil)
            }
        }
        let area = pagesView.convert(lasso.bounds, to: canvas)
        let shown = canvas.presentSpotPanel([[speak], ask], area: area) { [weak self] in
            guard let self, self.voice == nil else { return }
            self.askOverlay.showSpokenSpot(nil)
        }
        if shown { askOverlay.showSpokenSpot(lasso.points) }
    }

    /// Das Feld zum Sprechen neben `lasso` (Seitenpunkte): Mikrofon an, das Gesagte erscheint, ein Eintrag sendet es mit
    /// der Stelle (sendVoice). Solange es offen ist, geht kein Menü auf, und ein neues Lasso wird die Stelle
    private func beginVoice(_ lasso: LassoPath) {
        guard k > 0, !viewOnly else { return }
        if let session = voice { return retargetVoice(session, lasso) }
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        canvas.dismissSelectionMenu("Sprechen")
        let input = VoiceInput()
        // Walters App kennt kein Annotate: in anderen Dokumenten nur Ask
        let hint = isLaTeXDocument
            ? "Say your question, or what Claude should change here. Then tap Ask or Edit below."
            : Edition.isWalter ? "Say your question about this spot. Then tap Ask below."
            : "Say your question, or what Claude should write here. Then tap Ask or Annotate below."
        let panel = VoicePanel(input: input, sections: voiceSections(), placeholder: hint,
                               maxWidth: canvas.widestPanel, scale: view.traitCollection.displayScale,
                               palmGuard: canvas.drawingPolicy == .pencilOnly)
        panel.onClose = { [weak self] in self?.endVoice() }
        voice = VoiceSession(lasso: lasso, input: input, panel: panel)
        canvas.menusPaused = true
        askOverlay.showSpokenSpot(lasso.points)
        guard placeVoicePanel() else {
            endVoice()
            onFlashTimed("No room for the voice field here", 2.5)
            return
        }
        input.start()
        #if DEBUG
        NSLog("Sprache: Feld auf, %@", panel.debugSummary)
        #endif
    }

    /// Das Feld neben seine Stelle legen (auch nach dem Drehen oder einem neuen Lasso). false: kein Platz
    @discardableResult
    private func placeVoicePanel(animated: Bool = false) -> Bool {
        guard let session = voice else { return false }
        return canvas.placeBeside(session.panel, area: pagesView.convert(session.lasso.bounds, to: canvas),
                                  animated: animated)
    }

    /// Ein neues Lasso, während das Feld offen ist: Das ist jetzt die Stelle (das Gesagte bleibt)
    private func retargetVoice(_ session: VoiceSession, _ lasso: LassoPath) {
        guard !session.sending else { return }
        session.lasso = lasso
        askOverlay.showSpokenSpot(lasso.points)
        placeVoicePanel(animated: true)
        #if DEBUG
        NSLog("Sprache: neue Stelle %@", "\(lasso.bounds)")
        #endif
    }

    /// Claudes Einträge im Feld: wie in der Liste einer Auswahl (Edit, Suggestion, Annotate, Ask je mit −, +), ohne
    /// Speak, Typeset, + Space und Undo Edit
    private func voiceSections() -> [[UIAction]] {
        askGroups().compactMap { group -> [UIAction]? in
            let usable = group.filter { !["voice", "typeset", "space", "undo"].contains($0.mode ?? "") }
            guard !usable.isEmpty else { return nil }
            return usable.map { entry in
                UIAction(title: entry.short, image: UIImage(systemName: entry.symbol),
                         identifier: InkCanvasView.shortTitleIdentifier(entry.short),
                         discoverabilityTitle: entry.title) { [weak self] _ in
                    self?.sendVoice(effort: entry.effort, mode: entry.mode)
                }
            }
        }
    }

    /// Ein Eintrag im Feld: das Letzte fertig erkennen, dann geht das Gesagte mit der Stelle hinaus, auch wenn der Tab
    /// inzwischen wechselt (ohne weak, wie beim ∞; höchstens gut 4 s). Ohne Worte geht nichts hinaus
    private func sendVoice(effort: String, mode: String?) {
        guard let session = voice, !session.sending else { return }
        session.sending = true
        session.panel.setBusy(true)
        Task { @MainActor in
            let said = await session.input.finish()
            self.voiceFinished(session, said: said, effort: effort, mode: mode)
        }
    }

    private func voiceFinished(_ session: VoiceSession, said: String, effort: String, mode: String?) {
        let open = voice === session
        #if DEBUG
        NSLog("Sprache: fertig erkannt, %ld Zeichen, %@ %@", said.count, mode ?? "ask", effort)
        #endif
        guard !said.isEmpty else {
            // Nichts verstanden: nicht senden. Ist das Feld noch offen, hört es wieder zu
            guard open else { return }
            session.sending = false
            session.panel.setBusy(false)
            session.input.startOver()
            onFlashTimed("Nothing was understood – please say it again", 2.5)
            return
        }
        if open { endVoice() }
        sendSpotAsk(session.lasso, said: said, effort: effort, mode: mode)
    }

    /// Das Feld zu (✕, gesendet, Tab weg, Nur-Sehen): Mikrofon aus (außer das Letzte wird gerade für das Senden
    /// erkannt), Menüs wieder wie sonst, PencilKits Auswahl weg
    private func endVoice() {
        guard let session = voice else { return }
        voice = nil
        if !session.sending { session.input.cancel() }
        session.panel.dismiss()
        askOverlay.showSpokenSpot(nil)
        canvas.menusPaused = false
        endLassoSelection()
    }

    /// Frage oder Auftrag zu einer umkreisten Stelle: gesprochen (`said`: steht oben im Bild der Stelle und geht als Text
    /// mit, Ask.gesprochen) oder ohne Worte Ask aus der Liste ohne Striche (dann wie beim ∞: Claude erklärt die Stelle).
    /// Die Stelle ist das Lasso (die Markierung steht dort); ihr Bild zeigt sie samt Umgebung mit allem, was dort gedruckt
    /// oder geschrieben ist, das Bild der Seite das Lasso selbst. JPEG wie beim ∞ (mit Scan oder Foto als Hintergrund
    /// wäre ein PNG zu groß)
    private func sendSpotAsk(_ lasso: LassoPath, said: String?, effort: String, mode: String?) {
        guard k > 0, !layout.frames.isEmpty else { return }
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        let page = layout.page(at: lasso.bounds.midY)
        let frame = layout.frames[page]
        guard let spot = InfinityGesture.spot(lasso.bounds, frame: frame) else {
            onFlashTimed("The lasso is not on a page", 2)
            return
        }
        let toCanvas = CGAffineTransform(scaleX: k, y: k)
        let strokes = canvas.drawing.strokes
        // Ohne Worte muss dort etwas stehen: im PDF meist Gedrucktes, im Notizbuch Geschriebenes
        if said == nil {
            let spotArea = spot.offsetBy(dx: frame.minX, dy: frame.minY).applying(toCanvas)
            guard pdf != nil || strokes.contains(where: { $0.renderBounds.intersects(spotArea) }) else {
                onFlashTimed("There is nothing in the lasso – tap the microphone and say what you mean", 3)
                return
            }
        }
        let context = InfinityGesture.context(around: spot, pageSize: frame.size)
        let lassoOnPage = lasso.points.map { CGPoint(x: $0.x - frame.minX, y: $0.y - frame.minY) }
        // Für die Bilder nur die Striche der Seite und der Seiten um sie (nicht die ganze Zeichnung umrechnen)
        let span = PageExport.contextSpan(around: page, count: layout.frames.count, effort: effort)
        let spanArea = layout.frames[span.lowerBound].union(layout.frames[span.upperBound]).applying(toCanvas)
        let snap = PageExport(frames: layout.frames, pdf: pdf,
                              ink: PKDrawing(strokes: strokes.filter { $0.renderBounds.intersects(spanArea) })
                                  .transformed(using: toPage))
        let pageNotes = settledNotes(pages: page...page), spanNotes = settledNotes(pages: span)
        var made = Ask(id: UUID().uuidString, status: "local",
                       anchor: AskAnchor(page: page, x: Double(spot.minX), y: Double(spot.minY),
                                         w: Double(spot.width), h: Double(spot.height)),
                       pv: currentPagesVersion, effort: effort, created: Date().timeIntervalSince1970,
                       from: isPad ? "iPad" : "iPhone", mode: mode)
        made.gesprochen = said
        let ask = made
        // Im Bild steht das Gesagte (sehr Langes gekürzt; ganz geht es als Text mit), sonst die feste Frage
        let caption = said.map { "„" + ($0.count > 600 ? String($0.prefix(600)) + " …" : $0) + "“" } ?? Self.spotQuestion
        lassoPath = nil
        movedLasso = nil
        // Auswahl aufheben, sobald das Menü weg ist
        DispatchQueue.main.async { [weak self] in self?.endLassoSelection() }
        let folder = sync.asks.imageFolder(doc.id, ask.id)
        let asks = sync.asks, id = doc.id, latex = isLaTeXDocument
        // Hinweise auch, wenn diese Leinwand inzwischen zu ist (Tab gewechselt)
        let flash = onFlashTimed
        Task {
            let background = BackgroundWork("Frage an Claude vorbereiten")
            defer { background.end() }
            var e = snap
            e.notes = await pageNotes()
            let export = e
            do {
                try await PageExport.run {
                    let question = export.meaningJPEG(page: page, spot: spot, context: context, caption: caption)
                    let pageImage = export.askPageJPEG(page: page, lasso: lassoOnPage)
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    try question.write(to: folder.appendingPathComponent("question.jpg"), options: .atomic)
                    try pageImage.write(to: folder.appendingPathComponent("page.jpg"), options: .atomic)
                }
                asks.add(id, ask, preparing: true)
                let what = mode == "suggest" ? "Suggestion request"
                    : mode == "write" && latex ? "Edit request"
                    : mode == "write" || mode == "annotate" ? "Annotation request" : "Question"
                let level = effort == "thorough" ? " (thorough)" : effort == "fast" ? " (fast)" : ""
                flash("\(what) sent to Claude\(level)", 2)
            } catch {
                flash("Could not prepare the question: \(error.localizedDescription)", 3)
                return
            }
            e.notes = await spanNotes()
            await PageExport.writeContext(e, span: span, question: page, pv: ask.pv, effort: effort, to: folder)
            asks.prepared(id, ask.id)
        }
    }

    /// Hebt PencilKits Auswahl auf wie ein Werkzeugwechsel (das Lasso bleibt das Werkzeug) und nimmt ihr den Fokus.
    /// Ersetzt die Zeichnung nicht: Kein Rückgängig geht verloren, kein Strich unterwegs
    private func endLassoSelection() {
        guard canvas.tool is PKLassoTool else { return }
        canvas.tool = inkingTool()
        applyTool()
        canvas.endEditing(true)
    }

    /// Die Seite für Antworten wird einmal je App-Start vorgeladen
    private static var answerPageWarm = false

    /// Markierungen neu: nach Änderungen der Fragen, neuen Seiten, Drehen
    private func reloadAskMarks() {
        guard k > 0 else { return }
        let list = sync.asks.asks(doc.id)
        let pv = currentPagesVersion
        askOverlay.set(list, frames: layout.frames, pagesVersion: pv)
        askOverlay.layout(scale: k * canvas.zoomScale)
        if canvas.subviews.last !== askOverlay { canvas.bringSubviewToFront(askOverlay) }
        reloadGapMarks()
        // Notizen von Claude; was noch gesetzt werden muss, kommt danach
        // Kommt gesetzter Text dazu, zeichnet auch eine offene Übersicht nach
        notesOverlay.set(list, frames: layout.frames, pagesVersion: pv) { [weak self] in
            self?.reloadAskMarks()
            self?.onPagesChanged?()
        }
        // Neue Antwort, während das Dokument offen ist. Gesammelt, nicht ersetzt: Eine Markierung, die mit ihrer Seite
        // kurz verschwand (Seite gelöscht, dann Rückgängig), meldet sich danach nicht als neue Antwort
        let answered = Set(list.filter { $0.isAnswered && $0.isVisible }.map(\.id))
        if let known = knownAnswered, !answered.subtracting(known).isEmpty { onFlash("Claude answered") }
        knownAnswered = (knownAnswered ?? []).union(answered)
        // „Undo Edit“ fertig, während das Dokument offen ist
        let undone = Set(list.filter { $0.undone != nil && $0.isVisible }.map(\.id))
        if let known = knownUndone, !undone.subtracting(known).isEmpty { onFlash("Edit undone") }
        knownUndone = (knownUndone ?? []).union(undone)
        // Wie viele Fotoaufträge (Vortrag oder Zettel) noch warten oder in Arbeit sind (neben der Kamera; in Walters App
        // seit 19.12. abends auch)
        let queue = list.filter { $0.mode == "fotos" && $0.isWaiting && !$0.isUndoing && $0.deleting != true }.count
        if queue != photoQueueShown {
            photoQueueShown = queue
            let report = onPhotoQueue
            DispatchQueue.main.async { report(queue) }
        }
        // Die Seite für die Antworten schon laden, damit die erste Karte gleich etwas zeigt
        if !list.isEmpty, !Self.answerPageWarm {
            Self.answerPageWarm = true
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { AnswerPage.prewarm() }
        }
        // Die Frage der offenen Karte ist weg (gelöscht, auch auf einem anderen Gerät)
        if let card = answerCard, sync.asks.ask(doc.id, card.model.askID)?.isVisible != true {
            // Samt einer Vorschau eines Links, die am iPhone darüber liegen kann
            Self.dismissStack(from: card, animated: true)
        }
    }

    // MARK: Markierung antippen

    /// Nur Berührungen, die auf einer Markierung beginnen. Radierer und Zeigestift behalten ihre (Pencil am iPad,
    /// Finger am iPhone)
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard gestureRecognizer === askTap else { return true }
        // Er wählt die Stelle für den Text von Fotos: Antippen gilt dafür, auch auf einer Markierung
        if photoPlacement != nil { return false }
        let toolOwns = (erasing || pointing) && !viewOnly && (!isPad || touch.type == .pencil)
        guard !toolOwns else { return false }
        // Kann diese Berührung zeichnen, wartet PencilKit kurz, ob es ein Antippen wird; der Rand um die Markierung
        // bleibt dann schmal, damit ein Punkt gleich daneben Tinte wird. Sonst (Finger am iPad, nur Lesen) ist er
        // breiter, zum leichteren Treffen
        let canDraw = !viewOnly && (touch.type == .pencil || !isPad)
        // Knöpfe an einer Lücke („Typeset“, „×“): mit Pencil und Finger, wie die Sprechblasen
        if gapOverlay.button(at: touch.location(in: canvas), padding: canDraw ? 2 : 10) != nil {
            if askTap.state == .possible {
                askTap.touchCanDraw = canDraw
                askTap.touchCanDrag = false
            }
            return true
        }
        // Eine Notiz von Claude öffnet ihre Karte nur mit einer Berührung, die nicht schreibt (Finger am iPad): Mit
        // dem Pencil schreibt man auf sie wie auf die Seite
        if !canDraw, askOverlay.mark(at: touch.location(in: canvas), padding: 10) == nil,
           notesOverlay.hit(touch.location(in: notesOverlay)) != nil {
            if askTap.state == .possible {
                askTap.touchCanDraw = false
                askTap.touchCanDrag = false
            }
            return true
        }
        guard askOverlay.mark(at: touch.location(in: canvas), padding: canDraw ? 2 : 10) != nil else { return false }
        if askTap.state == .possible {
            askTap.touchCanDraw = canDraw
            // Lang drücken und ziehen verschiebt die Sprechblase (nicht im Nur-Sehen-Modus)
            askTap.touchCanDrag = !viewOnly
        }
        return true
    }

    @objc private func handleAskTap(_ g: MarkTapGesture) {
        if g.dragging { return dragMark(g) }
        guard g.state == .ended else { return }
        if let hit = gapOverlay.button(at: g.location(in: canvas), padding: 10) {
            gapButtonTapped(hit.id, hit.kind)
        } else if let id = askOverlay.mark(at: g.location(in: canvas), padding: 10) {
            showAnswer(id)
        } else if let note = notesOverlay.hit(g.location(in: notesOverlay)) {
            showAnswer(note.ask, note: note)
        }
    }

    /// Eine Sprechblase lang drücken und ziehen (Wunsch 13.12.: „die Sprechblasen, die nach dem Ask erscheinen,
    /// verschieben“): Sie hebt sich ab, folgt dem Finger oder Pencil und bleibt, wo sie losgelassen wird, an derselben
    /// Stelle relativ zu ihrer Frage (Ask.markAt, nur auf diesem Gerät). Dabei scrollt und zoomt die Seite nicht, und der
    /// Weg zählt nicht als Lasso
    private func dragMark(_ g: MarkTapGesture) {
        let p = g.location(in: canvas)
        switch g.state {
        case .began:
            guard let id = askOverlay.mark(at: p, padding: 10), let mark = askOverlay.view(for: id) else { return }
            lassoTracker.forget()
            lockScrolling()
            markDrag = (id, CGPoint(x: mark.center.x - p.x, y: mark.center.y - p.y))
            askOverlay.lift(id)
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            #if DEBUG
            NSLog("Asks-Debug: Sprechblase %@ abgehoben", String(id.prefix(8)))
            #endif
        case .changed:
            guard let drag = markDrag else { return }
            askOverlay.move(drag.id, center: CGPoint(x: p.x + drag.grip.x, y: p.y + drag.grip.y))
        case .ended:
            guard let drag = markDrag else { return }
            dropMark(drag.id, center: CGPoint(x: p.x + drag.grip.x, y: p.y + drag.grip.y))
        default:
            // Abgebrochen (zweiter Finger, Anruf …): zurück, wo sie vorher war
            guard let drag = markDrag else { return }
            markDrag = nil
            askOverlay.drop(drag.id, offset: nil, keep: true)
            unlockScrollingSoon()
        }
    }

    /// Die gezogene Sprechblase `id` wird bei `center` (Inhaltspunkte der Leinwand) losgelassen
    private func dropMark(_ id: String, center: CGPoint) {
        markDrag = nil
        let offset = askOverlay.offset(id, droppedAt: center)
        askOverlay.drop(id, offset: offset, keep: offset == nil)
        if let offset { sync.asks.moveMark(doc.id, id, to: offset) }
        unlockScrollingSoon()
        #if DEBUG
        NSLog("Asks-Debug: Sprechblase %@ losgelassen, Mitte %.1f, %.1f Seitenpunkte von der Ecke der Frage",
              String(id.prefix(8)), Double(offset?.x ?? .nan), Double(offset?.y ?? .nan))
        #endif
    }

    /// Karte mit der Antwort: am iPad neben der Markierung, am iPhone von unten (halb hoch, die Seite bleibt
    /// bedienbar; eine andere Markierung tauscht nur den Inhalt)
    private func showAnswer(_ id: String, note: NotesOverlay.Placed? = nil) {
        // Angetippt an einer Notiz: Die Karte zeigt auf die Notiz, sonst auf die Markierung
        let source: (view: UIView, rect: CGRect)
        if let note {
            source = (notesOverlay, note.place.text ?? note.place.bounds)
        } else {
            guard let mark = askOverlay.view(for: id) else { return }
            source = (mark, mark.bounds)
        }
        if let card = answerCard {
            card.model.askID = id
            card.model.note = note?.note
            askOverlay.highlight(id)
            // Am iPad wandert die Karte zur neuen Markierung
            if let pop = card.popoverPresentationController {
                pop.sourceView = source.view
                pop.sourceRect = source.rect
                pop.containerView?.setNeedsLayout()
            }
            return
        }
        guard presentedViewController == nil else { return }
        let model = AnswerCardModel(doc: doc.id, askID: id, asks: sync.asks)
        model.note = note?.note
        model.latex = isLaTeXDocument
        model.onDeleteNote = { [weak self, weak model] askID, note in
            guard let self else { return }
            self.sync.asks.deleteNote(self.doc.id, askID, note: note)
            model?.note = nil
        }
        let card = AnswerCardController(model: model)
        model.onDelete = { [weak self, weak card] askID in
            guard let self else { return }
            self.sync.asks.delete(self.doc.id, askID)
            // Über dismissStack wie jedes Schließen durch die App: Gleich danach will reloadAskMarks die Karte auch
            // schließen (die Frage ist jetzt unsichtbar), und nur das erste dismiss darf zählen
            if let card { CanvasController.dismissStack(from: card, animated: true) }
        }
        card.onClose = { [weak self] in self?.askOverlay.highlight(nil) }
        card.modalPresentationStyle = .popover
        card.preferredContentSize = CGSize(width: min(480, view.bounds.width - 40),
                                           height: min(520, view.bounds.height * 0.7))
        if let pop = card.popoverPresentationController {
            pop.sourceView = source.view
            pop.sourceRect = source.rect
            pop.permittedArrowDirections = .any
            // Antippen daneben schließt nur, was nicht schon zugeht (presentationControllerShouldDismiss)
            pop.delegate = self
            let sheet = pop.adaptiveSheetPresentationController
            sheet.detents = [.medium(), .large()]
            sheet.prefersGrabberVisible = true
            sheet.largestUndimmedDetentIdentifier = .medium
        }
        answerCard = card
        askOverlay.highlight(id)
        present(card, animated: true)
    }
}

extension CanvasController: UIPopoverPresentationControllerDelegate {
    /// Ein zweites Antippen neben der Karte, während sie vom ersten schon zugeht (etwa zweimal schnell daneben
    /// getippt), schließt nichts mehr: Ein zweites dismiss schlösse vermutlich den Editor (siehe dismissStack). Sonst
    /// wie ohne Delegate. Im iPhone-Simulator kam die Anfrage auch beim Wegwischen der Karte, kurz nachdem sie zu
    /// gehen begann (im Protokoll als Antippen); die Karte ging trotzdem zu, der Editor blieb (180, 28.11.)
    func presentationControllerShouldDismiss(_ presentationController: UIPresentationController) -> Bool {
        let closing = presentationController.presentedViewController.isBeingDismissed
        #if DEBUG
        if closing { NSLog("Asks-Debug: Antippen neben der Karte, während sie zugeht: nichts") }
        #endif
        return !closing
    }
}

// MARK: Suchen im gedruckten Text eines PDFs (Wunsch 5.12.): Lupe in der Leiste, Treffer unter der Tinte (PDFFind.swift)

extension CanvasController {
    /// Unter Leiste und Suchfeld: So weit reicht das Suchfeld (samt Abstand) in die Leinwand hinein
    static let findBarSpace: CGFloat = 52

    /// Die Suche geht auf: Text im Hintergrund lesen, mit `text` gleich suchen
    func openFind(text: String) {
        guard doc.kind == .pdf, let pdf, k > 0 else { return }
        finder.open(url: store.pdfURL(doc.id), pageCount: pdf.numberOfPages, frames: layout.frames, text: text)
        finder.overlay.visibleChanged(visiblePageRect())
    }

    func closeFind() { finder.close() }

    func findTextChanged(_ text: String, immediately: Bool = false) { finder.setText(text, immediately: immediately) }

    /// Zum nächsten (1) oder vorigen (-1) Treffer
    func stepFind(_ dir: Int) { finder.step(dir) }

    /// Enter im Suchfeld: den aktuellen Treffer zeigen (eine noch wartende Eingabe gilt sofort)
    func submitFind() { finder.submit() }

    /// Neues PDF: Text neu lesen (ist die Suche offen)
    fileprivate func findPDFChanged() {
        guard finder.isOpen else { return }
        guard let pdf else {
            finder.close()
            return
        }
        finder.documentChanged(url: store.pdfURL(doc.id), pageCount: pdf.numberOfPages, frames: layout.frames)
    }

    /// Sichtbarer Bereich der Leinwand in Seitenpunkten (alle Seiten untereinander)
    func visiblePageRect() -> CGRect {
        let s = k * canvas.zoomScale
        guard s > 0 else { return .null }
        return CGRect(x: canvas.contentOffset.x / s, y: canvas.contentOffset.y / s,
                      width: canvas.bounds.width / s, height: canvas.bounds.height / s)
    }

    /// Oben im freien Bereich (unter Leiste und Suchfeld): Seite und Höhe auf ihr. Dort beginnt die Suche
    fileprivate func findAnchor() -> (page: Int, y: CGFloat) {
        let s = k * canvas.zoomScale
        guard s > 0, !layout.frames.isEmpty else { return (0, 0) }
        let y = (canvas.contentOffset.y + canvas.contentInset.top + (finder.isOpen ? Self.findBarSpace : 0)) / s
        let page = layout.page(at: y)
        return (page, y - layout.frames[page].minY)
    }

    /// Frei sichtbarer Bereich in der Ansicht: unter Leiste und Suchfeld, über der Tastatur bzw. dem unteren Rand
    private func findFreeBand() -> (top: CGFloat, bottom: CGFloat) {
        let top = canvas.contentInset.top + Self.findBarSpace
        var bottom = canvas.bounds.height - canvas.contentInset.bottom
        if let keyboard = finder.keyboardFrame, let space = view.window?.windowScene?.screen.coordinateSpace {
            let r = view.convert(keyboard, from: space)
            if r.height > 0, r.minY < view.bounds.maxY, r.maxY > view.bounds.minY { bottom = min(bottom, r.minY) }
        }
        return (top, max(bottom, top + 40))
    }

    /// Die Tastatur der Suche kam, ging oder änderte ihre Größe. So weit sie die Leinwand verdeckt, wird deren unterer
    /// Rand größer: Sonst ließe sich das Ende des Dokuments nie über die Tastatur schieben, und ein Treffer dort bliebe
    /// unter ihr (Test S13 am Mac, 6.12.). Danach den aktuellen Treffer frei zeigen, falls er zu sehen war und die
    /// Tastatur ihn jetzt verdeckt (wer weggescrollt hat, bleibt, wo er ist). Geht sie weg oder die Suche zu, kommt der
    /// alte Rand zurück, und eine Ansicht jenseits des Endes rückt ans Ende
    fileprivate func findKeyboardChanged() {
        guard k > 0 else { return }
        let s = k * canvas.zoomScale
        var onScreen = false
        if finder.isOpen, let r = finder.currentBounds {
            let y0 = r.minY * s - canvas.contentOffset.y, y1 = r.maxY * s - canvas.contentOffset.y
            onScreen = y1 > 0 && y0 < canvas.bounds.height
        }
        var covered: CGFloat = 0
        if finder.isOpen, let keyboard = finder.keyboardFrame, let space = view.window?.windowScene?.screen.coordinateSpace {
            let r = view.convert(keyboard, from: space), frame = canvas.frame
            if r.height > 0, r.minY < frame.maxY, r.maxY > frame.minY, r.maxX > frame.minX, r.minX < frame.maxX {
                covered = frame.maxY - r.minY
            }
        }
        let base = canvas.contentInset.bottom - findKeyboardInset
        let extra = max(covered + 24 - base, 0)
        if abs(extra - findKeyboardInset) > 0.5 {
            let delta = extra - findKeyboardInset
            findKeyboardInset = extra
            canvas.contentInset.bottom += delta
            canvas.verticalScrollIndicatorInsets.bottom += delta
            let top = canvas.contentInset.top
            let maxY = max(canvas.contentSize.height + canvas.contentInset.bottom - canvas.bounds.height, -top)
            if canvas.contentOffset.y > maxY + 0.5 {
                canvas.setContentOffset(CGPoint(x: canvas.contentOffset.x, y: maxY), animated: true)
            }
        }
        if covered > 0, onScreen, let r = finder.currentBounds { revealFind(r) }
    }

    /// Den aktuellen Treffer zeigen (`r` in Seitenpunkten): Liegt er nicht gut sichtbar im freien Bereich, rückt er auf
    /// ein Drittel von dessen Höhe; quer nur, wenn er seitlich hinausragt (hineingezoomt). Weite Sprünge ohne
    /// Animation (sonst zeichnete sie alle Seiten dazwischen), danach die Tinte neu wie nach einem Seitensprung
    fileprivate func revealFind(_ r: CGRect) {
        guard k > 0 else { return }
        let s = k * canvas.zoomScale
        let band = findFreeBand()
        let offset0 = canvas.contentOffset
        var offset = offset0
        let y0 = r.minY * s - offset0.y, y1 = r.maxY * s - offset0.y
        if y0 < band.top + 4 || y1 > band.bottom - 8 {
            offset.y = r.minY * s - (band.top + (band.bottom - band.top) * 0.3)
        }
        let x0 = r.minX * s - offset0.x, x1 = r.maxX * s - offset0.x
        if x0 < 8 || x1 > canvas.bounds.width - 8 { offset.x = r.midX * s - canvas.bounds.width / 2 }
        let maxX = max(canvas.contentSize.width - canvas.bounds.width, 0)
        let maxY = max(canvas.contentSize.height + canvas.contentInset.bottom - canvas.bounds.height, -canvas.contentInset.top)
        offset.x = min(max(offset.x, 0), maxX)
        offset.y = min(max(offset.y, -canvas.contentInset.top), maxY)
        guard abs(offset.x - offset0.x) > 0.5 || abs(offset.y - offset0.y) > 0.5 else { return }
        let far = abs(offset.y - offset0.y) > canvas.bounds.height * 2
        canvas.setContentOffset(offset, animated: !far)
        if far {
            sendView(force: true)
            redrawInkSoon()
        }
    }

    /// Für Tests im Simulator: Stand der Suche, Lage der Ansicht und der aktuelle Treffer im Fenster (Punkte);
    /// `page`: dazu alle Treffer dieser Seite (Seitenpunkte auf ihr)
    func debugFindState(hitsOf page: Int? = nil) -> String {
        var text = finder.debugState()
        let s = k * canvas.zoomScale
        text += String(format: ", Zoom %.2f, oben y %.0f", canvas.zoomScale, (canvas.contentOffset.y + canvas.contentInset.top) / max(s, 0.001))
        func window(_ r: CGRect) -> CGRect {
            canvas.convert(CGRect(x: r.minX * s, y: r.minY * s, width: r.width * s, height: r.height * s), to: nil)
        }
        if let r = finder.currentBounds {
            let w = window(r)
            text += String(format: ", im Fenster x %.1f…%.1f y %.1f…%.1f", w.minX, w.maxX, w.minY, w.maxY)
        }
        // Über mehrere Zeilen: jede Zeile einzeln (pixel.mjs prüft je Zeile)
        let lines = finder.currentRects
        if lines.count > 1 {
            text += ", Zeilen im Fenster " + lines.map { r -> String in
                let w = window(r)
                return String(format: "[x %.1f…%.1f y %.1f…%.1f]", w.minX, w.maxX, w.minY, w.maxY)
            }.joined(separator: " ")
        }
        text += String(format: ", unterer Rand %.0f (Tastatur +%.0f)", canvas.contentInset.bottom, findKeyboardInset)
        let band = findFreeBand()
        text += String(format: ", frei %.0f…%.0f", band.top, band.bottom)
        if let page { text += ", Seite \(page): " + finder.debugHits(page: page) }
        return text
    }
}

#if DEBUG
// MARK: Nur für Tests im Simulator (Debug-Build)

extension CanvasController {
    /// Probeschrift für Tests: drei Wellenlinien oben links auf der Seite `frame` (Seitenpunkte), als Striche der Leinwand
    private func debugProbeStrokes(on frame: CGRect) -> [PKStroke] {
        let toCanvas = CGAffineTransform(scaleX: k, y: k)
        return (0..<3).map { line -> PKStroke in
            let y0 = frame.minY + 120 + CGFloat(line) * 40
            let points = (0...65).map { i -> PKStrokePoint in
                let x = CGFloat(i) * 4
                let p = CGPoint(x: frame.minX + 80 + x, y: y0 + 10 * sin(x / 12)).applying(toCanvas)
                return PKStrokePoint(location: p, timeOffset: Double(i) * 0.01, size: CGSize(width: 3 * k, height: 3 * k),
                                     opacity: 1, force: 1, azimuth: 0, altitude: .pi / 2)
            }
            return PKStroke(ink: PKInk(.pen, color: .black), path: PKStrokePath(controlPoints: points, creationDate: Date()))
        }
    }

    /// debug/strike?text=…: ein Strich wie von Hand durch gedruckten Text (siehe debugCommand). Die Fundstelle wie die
    /// Suche (PDFTextSearch, Seitenpunkte der Seite von ihrer oberen linken Ecke); der Strich leicht gewellt mitten
    /// durch die erste Zeile des Treffers
    private func debugStrike(_ items: [URLQueryItem]) {
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        let log: (String) -> Void = { NSLog("Asks-Debug: %@", $0) }
        guard doc.kind == .pdf, let pdf, k > 0, let text = value("text"), let pattern = FindText.pattern(text) else {
            return log("strike: kein PDF-Dokument oder kein text=")
        }
        let which = max(0, value("n").flatMap { Int($0) } ?? 0)
        let pages = Array(0..<pdf.numberOfPages)
        let search = PDFTextSearch(url: store.pdfURL(doc.id))
        Task { @MainActor [weak self] in
            let hits = await search.search(pattern, pages: pages, limit: which + 1).flatMap(\.hits)
            guard let self else { return }
            guard which < hits.count, let r = hits[which].rects.first, self.layout.frames.indices.contains(hits[which].page)
            else { return log("strike: „\(text)“ nicht gefunden (\(hits.count) Treffer)") }
            let page = hits[which].page, frame = self.layout.frames[page]
            let x0 = r.minX + 1, x1 = r.maxX - 1, y = r.midY
            let toCanvas = CGAffineTransform(scaleX: self.k, y: self.k)
            let points = (0...24).map { i -> PKStrokePoint in
                let t = CGFloat(i) / 24
                let p = CGPoint(x: frame.minX + x0 + (x1 - x0) * t, y: frame.minY + y + 0.6 * sin(t * 9)).applying(toCanvas)
                return PKStrokePoint(location: p, timeOffset: Double(i) * 0.012, size: CGSize(width: 2 * self.k, height: 2 * self.k),
                                     opacity: 1, force: 1, azimuth: 0, altitude: .pi / 2)
            }
            self.canvas.drawing.strokes.append(
                PKStroke(ink: PKInk(.pen, color: .black), path: PKStrokePath(controlPoints: points, creationDate: Date())))
            log(String(format: "strike: Seite %ld, x %.0f–%.0f, y %.1f: %@", page, Double(x0), Double(x1), Double(y), text))
            guard let mode = value("ask") else { return }
            // Ein Lasso nur um diesen Strich (Seitenpunkte, alle Seiten untereinander), wie debug/ask
            let box = CGRect(x: frame.minX + x0, y: frame.minY + y - 4, width: x1 - x0, height: 8).insetBy(dx: -16, dy: -16)
            let corners = [CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.maxX, y: box.minY),
                           CGPoint(x: box.maxX, y: box.maxY), CGPoint(x: box.minX, y: box.maxY)]
            self.lassoPath = LassoPath(points: corners, bounds: box, inkPrint: self.inkPrint(near: box))
            self.askClaude(effort: value("effort") ?? "quick", mode: mode,
                           from: SelectionMenuContext(space: nil, sourcePoint: .zero))
            log("strike: gefragt (\(mode))")
        }
    }

    /// debug/erasertest: misst den Radierer (Wunsch 9.12.: Größe nach der Dicke). Legt auf Seite 1 vierzig feine
    /// senkrechte Striche im Abstand 1, 2, … 40 Bildschirmpunkte rechts neben einen Punkt, radiert dort einmal wie ein
    /// Antippen und meldet, wie viele weg sind („Radierer-Debug: …“): so viele Punkte reicht er. Danach ist alles wie
    /// vorher (nichts davon wird gespeichert oder abgeglichen)
    private func debugEraserTest() {
        let log: (String) -> Void = { NSLog("Radierer-Debug: %@", $0) }
        guard k > 0, let frame = layout.frames.first else { return log("keine Seite") }
        let z = canvas.zoomScale, s = k * z
        let center = CGPoint(x: frame.minX + 200, y: frame.minY + 300)
        let toCanvas = CGAffineTransform(scaleX: k, y: k)
        let test = (1...40).map { d -> PKStroke in
            let x = center.x + CGFloat(d) / s
            let points = (0...4).map { i -> PKStrokePoint in
                PKStrokePoint(location: CGPoint(x: x, y: center.y - 20 + CGFloat(i) * 10).applying(toCanvas),
                              timeOffset: Double(i) * 0.01, size: CGSize(width: 0.1, height: 0.1), opacity: 1, force: 1,
                              azimuth: 0, altitude: .pi / 2)
            }
            return PKStroke(ink: PKInk(.pen, color: .black), path: PKStrokePath(controlPoints: points, creationDate: Date()))
        }
        let before = canvas.drawing
        settingDrawing = true
        canvas.drawing = PKDrawing(strokes: before.strokes + test)
        let n0 = canvas.drawing.strokes.count
        lastErasePoint = nil
        erase(at: center.applying(CGAffineTransform(scaleX: s, y: s)))
        let gone = n0 - canvas.drawing.strokes.count
        lastErasePoint = nil
        canvas.drawing = before
        settingDrawing = false
        log(String(format: "Radius %.0f pt, Kreis %.0f pt breit (Zoom %.2f, k %.3f): %ld von 40 Strichen weg",
                   eraserRadius, eraserCursor.bounds.width, z, k, gone))
    }

    /// debug/privat?liste: jeder Strich der Leinwand (höchstens 40), von oben nach unten: Seite (ab 1) und Höhe der Mitte
    /// in Seitenpunkten ab dem oberen Rand der Seite, Farbe (sRGB, Deckkraft mit vier Stellen) und was er ist: „Claude“,
    /// „grau privat“, „grau offen“ (Deckkraft 254/255) oder „nicht grau“; „↑offen“, wenn sein JSON zum Hochladen "offen":true
    /// trägt. Protokoll „Privat-Liste: …“
    private func debugPrivateList() {
        guard k > 0 else { return NSLog("Privat-Liste: keine Leinwand") }
        let strokes = canvas.drawing.strokes.sorted { $0.renderBounds.midY < $1.renderBounds.midY }
        let lines = strokes.prefix(40).map { s -> String in
            let mid = CGPoint(x: s.renderBounds.midX / k, y: s.renderBounds.midY / k)
            let page = layout.page(at: mid.y)
            let top = layout.frames.indices.contains(page) ? layout.frames[page].minY : 0
            let c = PrivateInk.components(s.ink)
            let kind = ClaudeInk.isClaude(s) ? "Claude"
                : PrivateInk.isGray(c.r, c.g, c.b) ? (PrivateInk.isPrivate(s) ? "grau privat" : "grau offen") : "nicht grau"
            let up = StrokeCodec.data(s).contains("\"offen\":true") ? " ↑offen" : ""
            return String(format: "Seite %ld y %.0f %@ (%.2f %.2f %.2f a %.4f)%@", page + 1, Double(mid.y - top), kind,
                          c.r, c.g, c.b, c.a, up)
        }
        NSLog("Privat-Liste: %ld Striche, %ld Seiten: %@", strokes.count, layout.frames.count,
              lines.joined(separator: " | "))
    }

    /// debug/claudeink: Claudes Tinte (ClaudeInk, Wunsch 9.12.). Protokoll „Claude-Tinte: …“
    /// - `&test`: Selbsttest ohne Leinwand und Server: ein Strich wie vom Helfer (Punkte, "by":"claude") und derselbe
    ///   ohne Kennzeichen; erkannt nach dem Ankommen, nach Speichern und Laden, verschoben (Lage wie nach dem Lasso),
    ///   in der Leinwand (Maßstab), hochgeladen (by im JSON, sonst nicht) und auf einem anderen Gerät (aus pk); die ID
    ///   hängt nicht am Kennzeichen
    /// - `&inject=N`: N Striche wie Claudes Tinte und N gewöhnliche auf Seite 1, eingefügt wie fremde Striche (mit
    ///   Server gehen sie hinauf wie jede Änderung)
    /// - `&remove`: wie „Remove Claude's Notes“; `&undo`: eine Sekunde danach Rückgängig. Zählt davor und danach
    private func debugClaudeInk(_ items: [URLQueryItem]) {
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        func has(_ name: String) -> Bool { items.contains { $0.name == name } }
        let say: (String) -> Void = { NSLog("Claude-Tinte: %@", $0) }
        let count: (CanvasController) -> String = { c in
            let all = c.canvas.drawing.strokes
            return "\(all.count) Striche, davon Claude \(all.filter { ClaudeInk.isClaude($0) }.count)"
        }
        if has("test") {
            let points = (0...10).map { j -> [Double] in [100 + Double(j) * 8, 300, Double(j) * 0.01, 0.8, 0.8, 1, 1, 0, 1.571] }
            var marked = WireStroke(ink: PKInk.InkType.pen.rawValue, c: [0.021, 0.275, 0.56, 1], p: points)
            marked.by = ClaudeInk.author
            let plain = WireStroke(ink: PKInk.InkType.pen.rawValue, c: [0.021, 0.275, 0.56, 1], p: points)
            func json(_ w: WireStroke) -> String {
                (try? JSONEncoder().encode(w)).flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
            }
            guard let a = StrokeCodec.decode(json(marked)), let b = StrokeCodec.decode(json(plain)) else {
                return say("Test: Dekodieren gescheitert")
            }
            var checks: [(String, Bool)] = []
            checks.append(("angekommen: Claude erkannt", ClaudeInk.isClaude(a)))
            checks.append(("angekommen: gewöhnlicher Strich nicht", !ClaudeInk.isClaude(b)))
            checks.append(("ID ohne Kennzeichen gleich", StrokeCodec.digest(a) == StrokeCodec.digest(b)))
            let loaded = DebugMeasure.roundTrip(PKDrawing(strokes: [a, b])).strokes
            let created = loaded.first?.path.creationDate.timeIntervalSince1970 ?? .nan
            checks.append(("gespeichert und geladen: Claude", loaded.count == 2 && ClaudeInk.isClaude(loaded[0])))
            checks.append(("gespeichert und geladen: gewöhnlicher nicht", loaded.count == 2 && !ClaudeInk.isClaude(loaded[1])))
            guard loaded.count == 2 else { return say("Test: nach dem Laden \(loaded.count) Striche") }
            var moved = loaded[0]
            moved.transform = moved.transform.concatenating(CGAffineTransform(translationX: 30, y: 40))
            checks.append(("verschoben: Claude", ClaudeInk.isClaude(moved)))
            let scaled = PKDrawing(strokes: [moved, loaded[1]]).transformed(using: CGAffineTransform(scaleX: 1.3, y: 1.3))
            checks.append(("im Maßstab der Leinwand: Claude", ClaudeInk.isClaude(scaled.strokes[0])))
            let up = StrokeCodec.data(moved), upPlain = StrokeCodec.data(loaded[1])
            checks.append(("hochgeladen: by im JSON", up.contains("\"by\":\"claude\"")))
            checks.append(("hochgeladen: gewöhnlicher ohne by", !upPlain.contains("\"by\"")))
            let other = StrokeCodec.decode(up)
            checks.append(("anderes Gerät (pk): Claude", other.map { ClaudeInk.isClaude($0) } == true))
            checks.append(("anderes Gerät (pk): gewöhnlicher nicht",
                           StrokeCodec.decode(upPlain).map { !ClaudeInk.isClaude($0) } == true))
            // Nur aus PencilKits Daten (ohne "by"): behält pk das Entstehungsdatum selbst?
            var bare = try? JSONDecoder().decode(WireStroke.self, from: Data(up.utf8))
            bare?.by = nil
            checks.append(("anderes Gerät, nur pk ohne by: Claude",
                           bare.flatMap { StrokeCodec.decode(json($0)) }.map { ClaudeInk.isClaude($0) } == true))
            let otherLoaded = other.map { DebugMeasure.roundTrip(PKDrawing(strokes: [$0])).strokes }
            checks.append(("anderes Gerät nach Speichern: Claude", otherLoaded?.first.map { ClaudeInk.isClaude($0) } == true))
            let failed = checks.filter { !$0.1 }.map { $0.0 }
            say("Test: \(checks.count - failed.count) von \(checks.count) ok"
                + (failed.isEmpty ? "" : ", FEHLER: " + failed.joined(separator: "; "))
                + String(format: "; Entstehungsdatum nach dem Laden %.3f s ab 1970 (gesetzt -3600)", created))
        }
        if let n = value("inject").flatMap({ Int($0) }), n > 0, k > 0, let frame = layout.frames.first {
            var add = RemoteChanges()
            for i in 0..<min(n, 200) {
                for claude in [true, false] {
                    let x0 = Double(frame.minX) + (claude ? 420 : 120), y = Double(frame.minY) + 200 + Double(i) * 14
                    let dy: Double = claude ? 0 : 4
                    let p = (0...10).map { j -> [Double] in [x0 + Double(j) * 8, y + dy, Double(j) * 0.01, 0.8, 0.8, 1, 1, 0, 1.571] }
                    var w = WireStroke(ink: PKInk.InkType.pen.rawValue, c: [0.021, 0.275, 0.56, 1], p: p)
                    if claude { w.by = ClaudeInk.author }
                    guard let data = try? JSONEncoder().encode(w), let text = String(data: data, encoding: .utf8) else { continue }
                    add.added.append((id: "claudeink-\(claude ? "c" : "n")-\(i)-\(Int(Date().timeIntervalSince1970))", data: text))
                }
            }
            pending.merge(add)
            applyPending()
            say("eingefügt: \(count(self))")
        }
        if has("remove") {
            let before = count(self)
            let n = removeClaudeInk()
            say("entfernt \(n): vorher \(before), nachher \(count(self))")
            if has("undo") {
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
                    guard let self else { return }
                    self.undo()
                    say("Rückgängig: \(count(self))")
                }
            }
        } else if !has("test") && value("inject") == nil {
            say(count(self))
        }
    }

    /// debug/lassoall: Lasso um alle Striche ohne Finger. PencilKit wählt sie selbst aus, wenn die Leinwand (oder ihre
    /// PKTiledView) selectAll: kann; der Weg ist ein Rechteck 20 pt um alle Striche. Dann wie lassoEnded nach einem Weg
    /// mit Fläche: Menü von selbst (openMenuAfterLasso)
    private func debugLassoAll() {
        let log: (String) -> Void = { NSLog("Asks-Debug: lassoall: %@", $0) }
        guard k > 0, !viewOnly, canvas.tool is PKLassoTool else { return log("erst debug/tool?mode=lasso&edit") }
        let strokes = canvas.drawing.strokes
        guard !strokes.isEmpty else { return log("keine Striche (erst debug/fingerlasso?ink)") }
        let selectAll = #selector(UIResponderStandardEditActions.selectAll(_:))
        var views: [UIView] = [canvas]
        if let cls = NSClassFromString("PKTiledView") { views += canvas.subviews.filter { $0.isKind(of: cls) } }
        var who = "keiner kann selectAll:"
        for view in views where view.responds(to: selectAll) && view.canPerformAction(selectAll, withSender: nil) {
            _ = view.perform(selectAll, with: nil)
            who = "selectAll: von \(type(of: view))"
            break
        }
        let box = strokes.reduce(CGRect.null) { $0.union($1.renderBounds) }
            .applying(CGAffineTransform(scaleX: 1 / k, y: 1 / k)).insetBy(dx: -20, dy: -20)
        let corners = [CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.maxX, y: box.minY),
                       CGPoint(x: box.maxX, y: box.maxY), CGPoint(x: box.minX, y: box.maxY)]
        lastLassoEnd = Date()
        lassoPaths += 1
        canvas.menuBlockedUntil = .distantPast
        lassoPath = LassoPath(points: corners, bounds: box, inkPrint: inkPrint(near: box))
        lassoDrawing = (canvas.drawing, k)
        movedLasso = nil
        log("\(who), \(strokes.count) Striche, Weg um x \(Int(box.minX))…\(Int(box.maxX)), y \(Int(box.minY))…\(Int(box.maxY)) (Seitenpunkte)")
        openMenuAfterLasso(path: lassoPaths, start: nil)
    }

    // MARK: Prüfen im Simulator: Lasso-Auswahl mit zwei Fingern (Wunsch 13.12.)

    /// PencilKit wählt alle Striche aus (selectAll: der Leinwand oder ihrer PKTiledView), ohne Menü und ohne Lasso der
    /// App; fürs Protokoll, wer es tat
    private func debugSelectAll() -> String {
        let selectAll = #selector(UIResponderStandardEditActions.selectAll(_:))
        var views: [UIView] = [canvas]
        if let tiled = PencilKitSelection.tiledView(in: canvas) { views.append(tiled) }
        for view in views where view.responds(to: selectAll) && view.canPerformAction(selectAll, withSender: nil) {
            _ = view.perform(selectAll, with: nil)
            return "selectAll: von \(type(of: view))"
        }
        return "keiner kann selectAll:"
    }

    /// debug/lassoxform: PencilKits Auswahl ohne Finger verformen, um herauszufinden, welcher Weg und welche
    /// Konvention stimmen (PencilKitSelection), und Hilfen dazu. Protokoll „Asks-Debug: lassoxform: …“
    /// - ohne weitere Angaben ein Versuch: `route=view|tiled`, `convention=viewCenter|viewOrigin|drawing|drawingCenter`
    ///   (Vorgabe: was die Geste nimmt), `scale=` (0.6), `angle=` Grad (30), `dx=`, `dy=` Bildschirmpunkte (0),
    ///   `steps=` (6, je 30 ms), `end=0`: offen lassen (Foto der Vorschau), dann `finish=end|cancel`
    /// - `all`: alle acht Wege und Konventionen nacheinander, je mit allem auswählen, Versuch, Rückgängig; am Ende eine
    ///   Übersicht und die beste Wahl für die Geste (wie `use=`)
    /// - `info`: was PencilKit gerade hat (Methoden, Auswahl, ihre Abbildungen)
    /// - `select`: alles auswählen (ohne Menü), `undo`: Rückgängig
    /// - `use=route,convention`: das nimmt die Geste (und debug/pinch) ab jetzt, `use=default`: wieder die Vorgabe
    /// - `glow=reselect|deselect|end|off`: das geschieht nach dem Verformen mit der Auswahl (PencilKitSelection.Glow),
    ///   `glow=default`: wieder die Vorgabe; `glowinfo`: Auswahl und Schein gerade (Ebenen im Fenster, versteckt?);
    ///   `ivars`: Namen und Typen der Instanzvariablen der Ansicht der Auswahl und ihrer Schein-Renderer
    private func debugLassoTransform(_ items: [URLQueryItem]) {
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        func has(_ name: String) -> Bool { items.contains { $0.name == name } }
        func number(_ name: String, _ fallback: CGFloat) -> CGFloat {
            guard let v = value(name).flatMap({ Double($0) }), v.isFinite, abs(v) < 1e5 else { return fallback }
            return CGFloat(v)
        }
        let log: (String) -> Void = { NSLog("Asks-Debug: lassoxform: %@", $0) }
        if has("info") {
            return PencilKitSelection.describe(canvas: canvas).forEach { log($0) }
        }
        if has("undo") {
            let could = canvas.undoManager?.canUndo ?? false
            canvas.undoManager?.undo()
            return log("Rückgängig (\(could ? "ging" : "nichts da")), \(canvas.drawing.strokes.count) Striche")
        }
        if has("select") { return log(debugSelectAll()) }
        if has("glowinfo") { return log("Schein: " + PencilKitSelection.describeGlow(canvas: canvas)) }
        if has("ivars") {
            guard let tiled = PencilKitSelection.tiledView(in: canvas) else { return log("ivars: keine PKTiledView") }
            if let view = PencilKitSelection.selectionView(in: tiled) {
                log("ivars Auswahl-Ansicht: " + PencilKitSelection.ivarTypes(of: view))
            }
            for (path, renderer) in PencilKitSelection.glowRenderers(tiled: tiled, canvas: canvas) {
                log("ivars \(path): " + PencilKitSelection.ivarTypes(of: renderer))
            }
            return
        }
        if let glow = value("glow") {
            if glow == "default" {
                UserDefaults.standard.removeObject(forKey: PencilKitSelection.glowKey)
            } else if PencilKitSelection.Glow(rawValue: glow) != nil {
                UserDefaults.standard.set(glow, forKey: PencilKitSelection.glowKey)
            } else {
                return log("glow=reselect|deselect|end|off|default")
            }
            let standard = PencilKitSelection.standardGlow.rawValue
            return log("Schein nach dem Verformen: \(PencilKitSelection.glow.rawValue) (Vorgabe der App: \(standard))")
        }
        if let use = value("use") {
            let parts = use.split(separator: ",").map(String.init)
            if use == "default" {
                UserDefaults.standard.removeObject(forKey: PencilKitSelection.routeKey)
                UserDefaults.standard.removeObject(forKey: PencilKitSelection.conventionKey)
            } else if parts.count == 2, PencilKitSelection.Route(rawValue: parts[0]) != nil,
                      PencilKitSelection.Convention(rawValue: parts[1]) != nil {
                UserDefaults.standard.set(parts[0], forKey: PencilKitSelection.routeKey)
                UserDefaults.standard.set(parts[1], forKey: PencilKitSelection.conventionKey)
            } else {
                return log("use=route,convention oder use=default")
            }
            return log("die Geste nimmt jetzt \(PencilKitSelection.route.rawValue)/\(PencilKitSelection.convention.rawValue)")
        }
        let scale = number("scale", 0.6), angle = number("angle", 30)
        let shift = CGPoint(x: number("dx", 0), y: number("dy", 0))
        let steps = max(1, min(Int(number("steps", 6)), 60))
        if let finish = value("finish") {
            guard let waiting = debugReshape else { return log("finish: kein offener Versuch") }
            debugReshape = nil
            let glow = finish == "cancel" ? waiting.selection.cancel() : waiting.selection.end()
            log("finish=\(finish): \(glow)")
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                guard let self else { return }
                log("finish=\(finish): " + self.debugReshapeResult(before: waiting.before, desired: waiting.desired).text)
            }
            return
        }
        if has("all") {
            let combos = PencilKitSelection.Route.allCases.flatMap { route in
                PencilKitSelection.Convention.allCases.map { (route, $0) }
            }
            var lines: [String] = []
            var best: (route: PencilKitSelection.Route, convention: PencilKitSelection.Convention, score: Int)?
            func run(_ i: Int) {
                guard i < combos.count else {
                    log("all: Übersicht: " + lines.joined(separator: "; "))
                    guard let best, best.score > 0 else { return log("all: keine Wahl passt") }
                    UserDefaults.standard.set(best.route.rawValue, forKey: PencilKitSelection.routeKey)
                    UserDefaults.standard.set(best.convention.rawValue, forKey: PencilKitSelection.conventionKey)
                    let standard = "\(PencilKitSelection.standardRoute.rawValue)/\(PencilKitSelection.standardConvention.rawValue)"
                    let chosen = "\(best.route.rawValue)/\(best.convention.rawValue)"
                    return log("all: beste Wahl \(chosen) (Punkte \(best.score) von 3), die Geste nimmt sie jetzt; "
                               + "Vorgabe der App: \(standard)")
                }
                let (route, convention) = combos[i]
                log("all: \(i + 1)/\(combos.count) \(route.rawValue)/\(convention.rawValue), " + debugSelectAll())
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in
                    guard let self else { return }
                    self.debugTransformExperiment(route: route, convention: convention, scale: scale, angle: angle,
                                                  shift: shift, steps: steps, end: true) { preview, result in
                        let score = (result ? 2 : 0) + (preview ? 1 : 0)
                        let previewText = preview ? "ja" : "nein", resultText = result ? "ja" : "nein"
                        lines.append("\(route.rawValue)/\(convention.rawValue) Vorschau \(previewText), Ergebnis \(resultText)")
                        if score > (best?.score ?? 0) { best = (route, convention, score) }
                        self.canvas.undoManager?.undo()
                        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { run(i + 1) }
                    }
                }
            }
            return run(0)
        }
        let route = value("route").flatMap { PencilKitSelection.Route(rawValue: $0) } ?? PencilKitSelection.route
        let convention = value("convention").flatMap { PencilKitSelection.Convention(rawValue: $0) }
            ?? PencilKitSelection.convention
        debugTransformExperiment(route: route, convention: convention, scale: scale, angle: angle, shift: shift,
                                 steps: steps, end: value("end") != "0") { _, _ in }
    }

    /// Ein Versuch für debug/lassoxform: PencilKits Auswahl auf dem Weg `route` mit der Konvention `convention` so
    /// verformen, wie zwei Finger es täten (Streckung `scale`, Drehung `angle` Grad um die Mitte der Auswahl, dazu
    /// `shift` Bildschirmpunkte), in `steps` Schritten je 30 ms. Danach prüft er die Vorschau (liegt die Ansicht der
    /// Auswahl, wo sie soll?) und mit `end` das Ergebnis (legte PencilKit die Striche mit derselben Abbildung ab?).
    /// `done(Vorschau, Ergebnis)`; ohne `end` bleibt er offen (debugReshape), und das Ergebnis ist false
    private func debugTransformExperiment(route: PencilKitSelection.Route, convention: PencilKitSelection.Convention,
                                          scale: CGFloat, angle: CGFloat, shift: CGPoint, steps: Int, end: Bool,
                                          done: @escaping (Bool, Bool) -> Void) {
        let log: (String) -> Void = { NSLog("Asks-Debug: lassoxform: %@", $0) }
        let name = "\(route.rawValue)/\(convention.rawValue)"
        guard k > 0, debugReshape == nil, reshape == nil,
              let selection = PencilKitSelection.find(in: canvas, pages: pagesView, k: k, route: route,
                                                      convention: convention),
              let box = selection.frameInDrawing
        else {
            log("\(name): keine Auswahl, der Weg fehlt oder ein Versuch ist offen (erst debug/lassoall)")
            return done(false, false)
        }
        let before = canvas.drawing
        selection.report = { log("\(name): danach " + $0) }
        let center = CGPoint(x: box.midX, y: box.midY)
        let z = max(canvas.zoomScale, 0.01)
        /// Die Abbildung nach dem Anteil `t` der Geste, in Leinwandpunkten der Zeichnung
        func desired(_ t: CGFloat) -> CGAffineTransform {
            let f = pow(scale, t), a = angle * t * .pi / 180
            return CGAffineTransform(translationX: -center.x, y: -center.y)
                .concatenating(CGAffineTransform(rotationAngle: a))
                .concatenating(CGAffineTransform(scaleX: f, y: f))
                .concatenating(CGAffineTransform(translationX: center.x + shift.x * t / z, y: center.y + shift.y * t / z))
        }
        let target = desired(1)
        canvas.selectionReshaped()
        let viewBefore = selection.view.frame
        guard selection.begin() else {
            log("\(name): PencilKit beginnt nicht")
            return done(false, false)
        }
        log("\(name): beginnt, Auswahl \(box.integral) (Zeichnung), Ansicht \(viewBefore.integral), Zoom \(z), "
            + "Ziel \(Similarity.describe(target)), an PencilKit \(Similarity.describe(selection.pencilKitTransform(for: target)))")
        for i in 1...steps {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.03 * Double(i)) {
                selection.change(desired(CGFloat(i) / CGFloat(steps)))
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.03 * Double(steps) + 0.3) { [weak self] in
            guard let self else { return }
            // Vorschau: das Rechteck der Ansicht vom Beginn, abgebildet, in den Koordinaten über ihr (frame einer
            // gedrehten Ansicht ist das umschließende Rechteck)
            let corners = [CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.maxX, y: box.minY),
                           CGPoint(x: box.maxX, y: box.maxY), CGPoint(x: box.minX, y: box.maxY)]
                .map { $0.applying(target).applying(selection.toView) }
            let xs = corners.map(\.x), ys = corners.map(\.y)
            let expected = CGRect(x: xs.min()!, y: ys.min()!, width: xs.max()! - xs.min()!, height: ys.max()! - ys.min()!)
            let actual = selection.view.frame
            func near(_ a: CGFloat, _ b: CGFloat) -> Bool { abs(a - b) < 3 }
            let corner = near(actual.minX, expected.minX) && near(actual.minY, expected.minY)
            let preview = corner && near(actual.maxX, expected.maxX) && near(actual.maxY, expected.maxY)
            var line = "\(name): Vorschau " + (preview ? "passt" : "passt nicht")
            line += ": Ansicht \(actual.integral), erwartet \(expected.integral)"
            line += ", transform der Ansicht \(Similarity.describe(selection.view.transform))"
            if let user = PencilKitSelection.transformValue(selection.view, "userTransform") {
                line += ", userTransform \(Similarity.describe(user))"
            }
            log(line)
            guard end else {
                self.debugReshape = (selection, before, target)
                log("\(name): offen, weiter mit finish=end oder finish=cancel")
                return done(preview, false)
            }
            log("\(name): Ende, " + selection.end())
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                guard let self else { return }
                let result = self.debugReshapeResult(before: before, desired: target)
                log("\(name): " + result.text)
                done(preview, result.ok)
            }
        }
    }

    /// Wie PencilKit die Striche seit `before` abgelegt hat, verglichen mit `desired` (Leinwandpunkte der Zeichnung),
    /// und ob danach noch eine Auswahl da ist
    private func debugReshapeResult(before: PKDrawing, desired: CGAffineTransform) -> (ok: Bool, text: String) {
        let m = PencilKitSelection.measure(before: before, after: canvas.drawing)
        var ok = false
        var text = "\(m.removed) Striche weg, \(m.added) neu, abgebildet "
        if let t = m.transform {
            ok = Similarity.close(t, desired)
            text += Similarity.describe(t)
            text += m.exact ? " (genau)" : " (aus Punkten)"
        } else if m.removed == 0, m.added == 0, Similarity.close(desired, .identity) {
            // Eingerastet auf die Ausgangslage: Dann ändert PencilKit zu Recht nichts
            ok = true
            text += "gar nicht (wie erwartet)"
        } else {
            text += "unbekannt"
        }
        text += ", erwartet \(Similarity.describe(desired))"
        text += "; Striche vorher \(m.boxes.0.integral), nachher \(m.boxes.1.integral)"
        if let after = PencilKitSelection.find(in: canvas, pages: pagesView, k: k)?.frameInDrawing {
            text += "; Auswahl danach \(after.integral)"
        } else {
            text += "; danach keine Auswahl"
        }
        text += "; Schein: " + PencilKitSelection.describeGlow(canvas: canvas)
        return (ok, "Ergebnis " + (ok ? "passt: " : "passt nicht: ") + text)
    }

    /// debug/pinch: wie zwei Finger auf der Auswahl, ohne Finger, über denselben Weg wie die echte Geste (pinchGrabs,
    /// reshapeBegan, reshapeChanged, reshapeEnded): Die Finger setzen `spread` Bildschirmpunkte auseinander waagrecht
    /// um die Mitte der Auswahl auf (160) und bewegen sich in `steps` Schritten je 30 ms (8) so, dass sie um `scale`
    /// (1.5) gestreckt und um `angle` Grad (20) gedreht stehen, dazu `dx`, `dy` Bildschirmpunkte verschoben (0).
    /// Danach: dieselbe Abbildung wie die Finger (mit Einrasten)? Protokoll „Asks-Debug: pinch: …“
    private func debugPinch(_ items: [URLQueryItem]) {
        func number(_ name: String, _ fallback: CGFloat) -> CGFloat {
            guard let v = items.first(where: { $0.name == name })?.value.flatMap({ Double($0) }), v.isFinite,
                  abs(v) < 1e5 else { return fallback }
            return CGFloat(v)
        }
        let log: (String) -> Void = { NSLog("Asks-Debug: pinch: %@", $0) }
        guard k > 0, reshape == nil, let selection = PencilKitSelection.find(in: canvas, pages: pagesView, k: k) else {
            return log("keine Auswahl, der Weg fehlt, oder es läuft schon eine (erst debug/lassoall)")
        }
        let scale = number("scale", 1.5), angle = number("angle", 20) * .pi / 180
        let s = k * canvas.zoomScale
        let move = CGPoint(x: number("dx", 0) / s, y: number("dy", 0) / s)
        let half = number("spread", 160) / 2 / s
        let steps = max(1, min(Int(number("steps", 8)), 60))
        let frame = selection.frame(in: pagesView)
        let c = CGPoint(x: frame.midX, y: frame.midY)
        let start = (CGPoint(x: c.x - half, y: c.y), CGPoint(x: c.x + half, y: c.y))
        /// Die Finger nach dem Anteil `t` der Bewegung (Seitenpunkte)
        func fingers(_ t: CGFloat) -> (CGPoint, CGPoint) {
            let f = pow(scale, t), a = angle * t
            func place(_ p: CGPoint) -> CGPoint {
                let v = CGPoint(x: p.x - c.x, y: p.y - c.y)
                return CGPoint(x: c.x + f * (v.x * cos(a) - v.y * sin(a)) + move.x * t,
                               y: c.y + f * (v.x * sin(a) + v.y * cos(a)) + move.y * t)
            }
            return (place(start.0), place(start.1))
        }
        guard pinchGrabs(start.0, start.1) else { return log("die Finger fassen die Auswahl nicht (pinchGrabs)") }
        let before = canvas.drawing
        reshapeBegan(start)
        guard reshape != nil else { return log("Verformen beginnt nicht") }
        log("beginnt, Finger \(start.0) und \(start.1) (Seitenpunkte), Auswahl \(frame.integral)")
        for i in 1...steps {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.03 * Double(i)) { [weak self] in
                self?.reshapeChanged(fingers(CGFloat(i) / CGFloat(steps)))
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.03 * Double(steps) + 0.2) { [weak self] in
            guard let self else { return }
            self.reshapeEnded(cancelled: false)
            let end = fingers(1)
            let k = self.k
            let desired = Similarity.transform(from: (CGPoint(x: start.0.x * k, y: start.0.y * k),
                                                      CGPoint(x: start.1.x * k, y: start.1.y * k)),
                                               to: (CGPoint(x: end.0.x * k, y: end.0.y * k),
                                                    CGPoint(x: end.1.x * k, y: end.1.y * k)))
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
                guard let self else { return }
                log(self.debugReshapeResult(before: before, desired: desired).text)
            }
        }
    }

    /// Befehle über Links, etwa `xcrun simctl openurl booted "notizbuch://debug/ask?page=1"`:
    /// - `debug/ask?page=N&effort=quick|thorough[&mode=write]`: Frage zu Seite N wie mit dem Lasso (steht dort nichts, erst
    ///   Probeschrift); mit mode=write wie „Claude schreiben lassen“
    /// - `debug/infinity?page=N&x=X&y=Y&w=W&rot=R`: ∞ mit dem Lasso auf Seite N (ab 0 wie bei ask), Mitte X, Y und
    ///   Breite W in Seitenpunkten (Vorgabe 200, 200, 80), um R Grad geneigt; Protokoll „Lasso-∞: …“
    /// - `debug/card?ask=<id>|first|last`: Karte der Frage zeigen
    /// - `debug/strike?text=…[&n=N][&ask=write|suggest|…][&effort=…]`: ein Strich wie von Hand durch gedruckten Text
    ///   (Wunsch 18.12.: Durchgestrichenes klar treffen). Findet `text` wie die Suche (PDFKit; der N-te Treffer, ab 0)
    ///   und streicht die erste Zeile des Treffers durch; mit ask gleich ein Lasso nur um diesen Strich und so gefragt.
    ///   Protokoll „Asks-Debug: strike: Seite …“
    /// - `debug/undo?ask=<id>|first|last`: „Undo This Edit“ wie in der Karte; `debug/undo?lasso`: wie „Undo Edit“ im
    ///   Lasso-Menü (die Stelle des letzten Lassos, sonst der letzte Auftrag)
    /// - `debug/delete?ask=<id>|first|last`: Markierung löschen
    /// - `debug/clearmarks[?undo[&redo]]`: wie „Remove Claude's Marks“ (alle fertigen Markierungen weg); mit undo eine
    ///   Sekunde danach Rückgängig, mit redo noch eine Sekunde danach Wiederholen
    /// - `debug/carddelete?ask=…`: wie „Löschen“ in der Bestätigung „Markierung löschen?“ der Karte (dieselbe Closure,
    ///   sie schließt also auch die Karte); `debug/notedelete?ask=…&note=N`: wie „Diese Notiz entfernen“ (Notiz N der
    ///   Frage, ab 0). Ist die Karte nicht offen, geht sie vorher auf; 1,5 s danach steht im Protokoll, ob Editor und
    ///   Karte noch offen sind. Menü und Bestätigung der Karte selbst laufen dabei nicht mit
    /// - `debug/dismissprobe`: von da an jedes dismiss ins Protokoll („Asks-Debug: Dismiss-Probe: …“, mit Aufrufern),
    ///   bis die App endet. Zeigt, wer den Editor schließt, soweit es über dismiss(animated:completion:) geht (siehe
    ///   auch „Asks-Debug: Editor zu“ in TabsModel)
    /// - `debug/pages?delete=N`, `?insert=N`, `?undo`, `?done`: Seiten ändern, Rückgängig, Rückgängig verwerfen
    /// - `debug/state`: nur den Stand
    /// Danach steht der Stand der Fragen im Protokoll („Asks-Debug: …“)
    /// - `debug/link…`: Vorschau auf das Ziel eines Links (siehe `debugLink`, Protokoll „Link-Debug: …“)
    /// - `debug/pen`: die fünf Stiftbreiten, wie PencilKit sie hier zeichnet (Protokoll „Link-Debug: Stift …“)
    /// - `debug/roll…`: Pencil Pro zweimal hin und her drehen (siehe `debugRoll`, Protokoll „Rolle-Debug: …“)
    /// - `debug/fingerlasso[?ink]`: Lasso auch mit dem Finger, um das Menü einer Auswahl im Simulator zu prüfen
    ///   (Protokoll „Asks-Debug: fingerlasso …“ mit der Zahl der Striche, das Menü selbst „InkCanvasView: Menü mit allen
    ///   Einträgen …“)
    /// - `debug/lassoall`: wie ein Lasso um alle Striche, für ein Werkzeug, das nur gerade Linien zieht: PencilKit wählt
    ///   alles aus (selectAll:, wenn es das kann), dann dasselbe wie nach einem echten Lasso (Menü geht von selbst auf).
    ///   Protokoll „Asks-Debug: lassoall: …“, danach „Asks-Debug: Menü nach dem Lasso: …“
    /// - `debug/menu`: die Claude-Einträge des Auswahl-Menüs mit an/aus („Asks-Debug: menu: …“)
    /// - `debug/menuextras?on=1|0`: dem Menü einer Auswahl Einträge dazulegen wie iPadOS am iPad (Befehle, nachgeladene
    ///   Einträge, siehe InkCanvasView.debugMenuExtras); die Liste muss trotzdem kommen
    /// - `debug/gaps`: Stand der Lücken („Lücken-Debug: …“: Server, eigene Aufträge, was zu sehen ist, Knöpfe)
    /// - `debug/gapline?y0=&y1=[&x=]`: wie eine gerade Linie des Lassos von y0 nach y1 (Seitenpunkte, alle Seiten
    ///   untereinander), nachdem PencilKit fertig ist
    /// - `debug/gaptap?id=&kind=close|typeset`: wie Antippen eines Knopfs an einer Lücke
    /// - `debug/gapink?id=&lines=N`: Probeschrift in eine Lücke (eigene Striche)
    /// - `debug/pkdump[?filter=…]`: Klassen und Methoden von PencilKit rund um die Lasso-Auswahl und die Ansichten unter
    ///   der Leinwand (DebugPencilKit, Protokoll „PK-Dump: …“)
    /// - `debug/markask?page=N[&x=&y=&w=&h=]`: eine beantwortete Frage nur auf diesem Gerät (ohne Server, ohne Bilder),
    ///   Rechteck in Seitenpunkten (Vorgabe 300, 200, 160, 40): eine blaue Sprechblase zum Prüfen
    /// - `debug/markmove?ask=…&dx=&dy=` (Bildschirmpunkte, Vorgabe 0, 60): wie lang drücken und die Sprechblase so weit
    ///   ziehen; `&reset`: zurück an ihren gewohnten Platz. Protokoll mit der Stelle danach
    /// - `debug/pktrace[?filter=…]`: ab jetzt PencilKits Aufrufe rund ums Verformen einer Auswahl im Protokoll
    ///   (DebugPencilKit.trace, „PK-Trace: …“)
    /// - `debug/lassoxform…`: die Auswahl ohne Finger verformen, Weg und Konvention prüfen (siehe debugLassoTransform)
    /// - `debug/pinch?scale=&angle=&dx=&dy=&spread=&steps=`: wie zwei Finger auf der Auswahl, über den Weg der echten
    ///   Geste (siehe debugPinch)
    /// - `debug/zoom?scale=Z`: Zoom der Seite
    func debugCommand(_ url: URL) {
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        func has(_ name: String) -> Bool { items.contains { $0.name == name } }
        let log: (String) -> Void = { NSLog("Asks-Debug: %@", $0) }
        let list = sync.asks.asks(doc.id)
        func pick() -> String? {
            switch value("ask") {
            case nil, "first"?: return list.first?.id
            case "last"?: return list.last?.id
            case let id?: return id
            }
        }
        switch url.path {
        case "/erasertest":
            return debugEraserTest()
        case "/claudeink":
            return debugClaudeInk(items)
        case "/privat":
            // Graue Schrift sieht nur Mathias: Selbsttest von PrivateInk (Protokoll „Privat-Test: …“); &liste: die Striche
            // der Leinwand, je mit Seite, Farbe und ob privat oder offen („Privat-Liste: …“)
            if has("liste") { return debugPrivateList() }
            return NSLog("Privat-Test: %@", PrivateInk.selfTest())
        case "/link":
            return debugLink(items)
        case "/wire":
            // Striche wie aus dem Browser (nur Punkte, kein PencilKit-Original), je Breite des Browsers eine waagrechte
            // Linie auf Seite 1, eingefügt wie fremde Striche. &x=, &y= (Seitenpunkte) für den Anfang; &scale=S hängt
            // die Zweitskala als zehnten Wert an (der Browser schickt nur neun); &ink=monoline statt des Stifts.
            // Zum Nachmessen, wie dick PencilKit solche Striche zeichnet (Mathias 19.11.: dünnster unsichtbar)
            guard k > 0, let frame = layout.frames.first else { return NSLog("Link-Debug: Draht: keine Seite") }
            let x0 = Double(frame.minX) + (value("x").flatMap { Double($0) } ?? 100)
            let y0 = Double(frame.minY) + (value("y").flatMap { Double($0) } ?? 600)
            let second = value("scale").flatMap { Double($0) }
            let ink = value("ink") == "monoline" ? PKInk.InkType.monoline : PKInk.InkType.pen
            let widths: [Double] = [1.8, 2.5, 3.2, 4.2, 6.5]
            for (i, w) in widths.enumerated() {
                let points = (0...20).map { j -> [Double] in
                    var p = [x0 + Double(j) * 15, y0 + Double(i) * 24, Double(j) * 0.02, w, w, 1, 1, 0, 1.571]
                    if let second { p.append(second) }
                    return p
                }
                let wire = WireStroke(ink: ink.rawValue, c: [0.1, 0.1, 0.11, 1], p: points)
                guard let data = try? JSONEncoder().encode(wire), let json = String(data: data, encoding: .utf8) else {
                    continue
                }
                pending.added.append((id: "draht-\(Int(x0))-\(Int(y0))-\(i)", data: json))
            }
            applyPending()
            return NSLog("Link-Debug: Draht: 5 Linien %@ bei x %.0f, y %.0f (Seite), Zweitskala %@, k %.3f, Breiten %@",
                         ink == .monoline ? "Feinstift" : "Stift", x0 - Double(frame.minX), y0 - Double(frame.minY),
                         second.map { String($0) } ?? "keine", Double(k),
                         widths.map { String($0) }.joined(separator: " "))
        case "/browserids":
            // Zum Prüfen im Simulator: zehn Browser-Striche (Maus und Stift, fünf Breiten), eingefügt wie fremde Striche. Kennt die
            // App sie unter der ID des Browsers (Leinwand, Datei, nach Neustart), ein anderes Gerät nach dem Hochladen
            // mit Vermerk, kommt nach Verlust des Sync-Stands nichts doppelt, und löscht der Browser sie alle? Trifft
            // der Speicher die beim Einfügen gemerkten Prüfsummen? Nur ohne Server: Sonst gingen die Striche hinauf
            guard !sync.isConfigured else { return NSLog("Link-Debug: Browser-IDs: nur ohne Server") }
            guard k > 0, let frame = layout.frames.first else { return NSLog("Link-Debug: Browser-IDs: keine Seite") }
            let say = { (s: String) in NSLog("Link-Debug: Browser-IDs: %@", s) }
            let wires = DebugMeasure.browserLike(origin: CGPoint(x: frame.minX, y: frame.minY + 420), straight: false)
            let wired = DebugMeasure.changes(wires)
            let wanted = Set(wired.map { $0.id })
            let before = canvas.drawing.strokes.count
            let aliasesBefore = sync.aliases(doc.id).count
            var add = RemoteChanges()
            add.added = wired
            pending.merge(add)
            applyPending()
            say(DebugMeasure.cacheHits(Array(canvas.drawing.strokes.dropFirst(before)), toPage: toPage,
                                       aliases: sync.aliases(doc.id)))
            DebugMeasure.pinKeys(wired, k: k).forEach { say($0) }
            let onCanvas = Set(StrokeIDCache.shared.ids(for: canvas.drawing.strokes, toPage: toPage,
                                                        aliases: sync.aliases(doc.id)))
            say(String(format: "eingefügt %ld, Aliase %ld → %ld, unter Browser-ID auf der Leinwand %ld/%ld",
                       canvas.drawing.strokes.count - before, aliasesBefore, sync.aliases(doc.id).count,
                       wired.filter { onCanvas.contains($0.id) }.count, wired.count))
            // Wie in einer geschlossenen Datei (deliver, Faktor 1), dann gespeichert und geladen
            var fileAliases: [String: String] = [:]
            var fileRekeyed = false
            let file = StrokeCodec.apply(add, to: PKDrawing(), aliases: &fileAliases, rekeyed: &fileRekeyed)?.drawing
                ?? PKDrawing()
            let inFile = Set(StrokeIDCache.shared.ids(for: file.strokes, aliases: fileAliases))
            let reloaded = Set(DebugMeasure.freshIDs(DebugMeasure.roundTrip(file).strokes, toPage: .identity,
                                                     aliases: fileAliases))
            say(String(format: "Datei: unter Browser-ID %ld/%ld, nach Speichern und Laden %ld/%ld",
                       wired.filter { inFile.contains($0.id) }.count, wired.count,
                       wired.filter { reloaded.contains($0.id) }.count, wired.count))
            // Neustart: Zeichnung und Sync-Stand auf die Platte, dann von dort (IDs ohne Zwischenspeicher)
            saveNow()
            persistSyncStateNow()
            store.waitForWrites()
            let stored = (try? Data(contentsOf: store.folder(doc.id).appendingPathComponent("sync.json")))
                .flatMap { try? JSONDecoder().decode(DocSyncState.self, from: $0) }
            let diskAliases = stored?.aliases ?? [:]
            let diskDrawing = (try? Data(contentsOf: store.drawingURL(doc.id))).flatMap { try? PKDrawing(data: $0) }
                ?? PKDrawing()
            let restarted = Set(DebugMeasure.freshIDs(diskDrawing.transformed(using: CGAffineTransform(scaleX: k, y: k)).strokes,
                                                      toPage: toPage, aliases: diskAliases))
            say(String(format: "Neustart (Datei und sync.json, ohne Zwischenspeicher): Aliase auf der Platte %ld, "
                       + "unter Browser-ID %ld/%ld", diskAliases.count,
                       wired.filter { restarted.contains($0.id) }.count, wired.count))
            // Ein anderes Gerät mit derselben App, nachdem diese App die Striche (etwa nach einem Grabstein) hochgeladen hat
            let ids = StrokeIDCache.shared.ids(for: canvas.drawing.strokes, toPage: toPage, aliases: sync.aliases(doc.id))
            var flagged: [(id: String, data: String)] = []
            var unflagged: [(id: String, data: String)] = []
            var viewerDev = 0.0
            for (id, stroke) in zip(ids, canvas.drawing.strokes) where wanted.contains(id) {
                let data = DebugMeasure.upload(stroke, toPage: toPage, alias: true)
                flagged.append((id: id, data: data))
                unflagged.append((id: id, data: DebugMeasure.upload(stroke, toPage: toPage, alias: false)))
                if let wire = wires.first(where: { DebugMeasure.wireID($0) == id }) {
                    viewerDev = max(viewerDev, DebugMeasure.viewerWidthDeviation(data, wire))
                }
            }
            say(String(format: "mit Vermerk hochgeladen %ld: anderes Gerät kennt sie (Datei) %ld, (Leinwand k 0,523) %ld; "
                       + "ohne Vermerk %ld; Breite im Viewer weicht höchstens %.4f ab", flagged.count,
                       DebugMeasure.otherDevice(flagged, scale: 1), DebugMeasure.otherDevice(flagged, scale: 0.523),
                       DebugMeasure.otherDevice(unflagged, scale: 1), viewerDev))
            // Sync-Stand verloren: dieselben Striche kommen noch einmal, die Aliase fehlen
            let keep = sync.aliases(doc.id)
            sync.withAliases(doc.id) { $0 = [:] }
            let beforeAgain = canvas.drawing.strokes.count
            pending.merge(add)
            applyPending()
            say(String(format: "Verlust: noch einmal geliefert, eingefügt %ld (erwartet 0), Aliase wieder %ld/%ld",
                       canvas.drawing.strokes.count - beforeAgain, sync.aliases(doc.id).count, keep.count))
            // Die übrigen Aliase des Dokuments wieder dazu: Die Messung soll keine verlieren
            sync.withAliases(doc.id) { $0.merge(keep) { current, _ in current } }
            // Der Browser löscht alle zehn
            var gone = RemoteChanges()
            gone.removed = wanted
            pending.merge(gone)
            applyPending()
            return say(String(format: "Browser löscht: übrig %ld (erwartet 0), Aliase %ld",
                              canvas.drawing.strokes.count - before, sync.aliases(doc.id).count))
        case "/browserwidth":
            // Zum Prüfen im Simulator: zehn waagrechte schwarze Linien wie aus dem Browser (Maus, Stift mit Druck 0,6), eingefügt
            // wie fremde Striche. Dicke als Bild (PKDrawing.image) und auf der Leinwand (Bild der Ansicht nach einer
            // Sekunde, minus vorher). &y= Seitenpunkte der ersten Linie (Vorgabe 120); &clear löscht sie wie der Browser
            // (danach ausführen). Nur ohne Server: Sonst gingen die Linien hinauf, in den Browser und auf alle Geräte
            guard !sync.isConfigured else { return NSLog("Link-Debug: Browser-Dicke: nur ohne Server") }
            guard k > 0, let frame = layout.frames.first else { return NSLog("Link-Debug: Browser-Dicke: keine Seite") }
            let y0 = Double(frame.minY) + (value("y").flatMap { Double($0) } ?? 120)
            let wires = DebugMeasure.browserLike(origin: CGPoint(x: frame.minX, y: CGFloat(y0)), straight: true,
                                                 color: [0, 0, 0, 1])
            let wired = DebugMeasure.changes(wires)
            if has("clear") {
                var gone = RemoteChanges()
                gone.removed = Set(wired.map { $0.id })
                let before = canvas.drawing.strokes.count
                pending.merge(gone)
                applyPending()
                return NSLog("Link-Debug: Browser-Dicke: gelöscht %ld (erwartet 10), Aliase %ld",
                             before - canvas.drawing.strokes.count, sync.aliases(doc.id).count)
            }
            let baseline = DebugMeasure.snapshot(canvas)
            let count = canvas.drawing.strokes.count
            var add = RemoteChanges()
            add.added = wired
            pending.merge(add)
            applyPending()
            NSLog("Link-Debug: Browser-Dicke: %@", DebugMeasure.cacheHits(Array(canvas.drawing.strokes.dropFirst(count)),
                                                                    toPage: toPage, aliases: sync.aliases(doc.id)))
            let ids = StrokeIDCache.shared.ids(for: canvas.drawing.strokes, toPage: toPage, aliases: sync.aliases(doc.id))
            let image = wires.map { wire -> String in
                guard let j = ids.firstIndex(of: DebugMeasure.wireID(wire)) else { return "?" }
                var s = canvas.drawing.strokes[j]
                s.transform = StrokeCodec.pageTransform(s, toPage)
                return String(format: "%.2f→%.2f", wire.p[0][3], DebugMeasure.imageThickness(s, y: wire.p[0][1], x0: wire.p[0][0]))
            }
            NSLog("Link-Debug: Browser-Dicke Bild (Breite im Browser→Dicke, Seitenpunkte): Maus %@ | Stift %@",
                  image[0..<5].joined(separator: " "), image[5...].joined(separator: " "))
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
                guard let self else { return }
                let after = DebugMeasure.snapshot(self.canvas)
                let factor = self.k * self.canvas.zoomScale
                let offset = self.canvas.bounds.origin
                let measured = wires.map { wire -> String in
                    let t = DebugMeasure.canvasThickness(before: baseline, after: after, factor: factor, offset: offset,
                                                         y: wire.p[0][1], x0: wire.p[0][0])
                    return String(format: "%.2f→%.2f", wire.p[0][3], t)
                }
                NSLog("Link-Debug: Browser-Dicke Leinwand (k %.3f, Zoom %.2f): Maus %@ | Stift %@", Double(self.k),
                      Double(self.canvas.zoomScale), measured[0..<5].joined(separator: " "),
                      measured[5...].joined(separator: " "))
            }
            return NSLog("Link-Debug: Browser-Dicke: 10 Linien ab y %.0f (Seite), x %.0f bis %.0f, k %.3f, IDs erkannt %ld/10",
                         y0 - Double(frame.minY), 100.0, 400.0, Double(k), image.filter { $0 != "?" }.count)
        case "/idtime":
            // Zum Prüfen im Simulator: Was kosten die Aliase beim Erfassen der IDs? &n= Striche (Vorgabe 20000)
            let n = value("n").flatMap { Int($0) } ?? 20000
            return NSLog("Link-Debug: IDs Zeit: %@", DebugMeasure.idTiming(n: n))
        case "/roll":
            return debugRoll(items)
        case "/fingerlasso":
            // Lasso auch mit dem Finger (im Simulator ist jede Berührung ein Finger), um das Menü einer Auswahl zu
            // prüfen; vorher debug/tool?mode=lasso&edit. &ink: vorher Probeschrift oben links auf Seite 1. Das Protokoll
            // nennt, wo sie im Fenster liegt (Punkte), zum Umkreisen, und wie viele Striche auf der Leinwand sind. Den
            // Weg des Lassos merkt sich die App dann auch vom Finger (wohin das Menü geht, „Claude fragen“). &off: wieder
            // wie sonst (am iPad zeichnet nur der Pencil), etwa um bei offener Liste zu prüfen, was ein Finger am iPad tut
            if has("off") {
                canvas.drawingPolicy = isPad ? .pencilOnly : .anyInput
                if isPad { lassoTracker.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)] }
                return log("fingerlasso: aus, " + (isPad ? "nur der Pencil zeichnet" : "Finger zeichnet (iPhone)"))
            }
            canvas.drawingPolicy = .anyInput
            lassoTracker.allowedTouchTypes = [NSNumber(value: UITouch.TouchType.direct.rawValue),
                                              NSNumber(value: UITouch.TouchType.pencil.rawValue)]
            var box = CGRect.null
            if has("ink"), k > 0, let frame = layout.frames.first {
                let strokes = debugProbeStrokes(on: frame)
                canvas.drawing.strokes.append(contentsOf: strokes)
                box = strokes.reduce(CGRect.null) { $0.union($1.renderBounds) }
            }
            let zoomed = box.applying(CGAffineTransform(scaleX: canvas.zoomScale, y: canvas.zoomScale))
            return log("fingerlasso: an, Werkzeug \(canvas.tool is PKLassoTool ? "Lasso" : "kein Lasso"), "
                       + "\(canvas.drawing.strokes.count) Striche, Probeschrift im Fenster "
                       + (box.isNull ? "keine" : "\(canvas.convert(zoomed, to: nil))"))
        case "/gaps":
            reloadGapMarks()
            var st = "kein Stand"
            if let g = gapState {
                let gaps = g.gaps.map { "\($0.id) S.\($0.page) y \(Int($0.y)) h \(Int($0.h))" }.joined(separator: ", ")
                let ops = g.ops.map { op -> String in
                    "\(op.id.prefix(8)) \(op.op) \(op.status)" + (op.note.map { " (\($0))" } ?? "")
                }.joined(separator: ", ")
                st = "v \(g.v) pv \(g.pv) dv \(g.dv), Lücken \(gaps); Aufträge \(ops)"
            }
            let mine = gapLocal.map { "\($0.key.prefix(8)) \($0.value.op)\($0.value.acked ? " angenommen" : "")" }.joined(separator: ", ")
            let local = store.documents.first { $0.id == doc.id }?.pdfVersion ?? 0
            let shown = gapMarksNow().map { m -> String in
                let what: String
                switch m.kind {
                case .ready(let ink): what = ink ? "Typeset" : "×"
                case .busy(let text): what = text
                }
                return "\(m.id.prefix(8)) y \(Int(m.rect.minY)) h \(Int(m.rect.height)) \(what)"
            }
            let buttons = shown.isEmpty ? "" : "; Knöpfe " + gapMarksNow().compactMap { m -> String? in
                guard let v = gapOverlay.view(for: m.id, .typeset) ?? gapOverlay.view(for: m.id, .close) else { return nil }
                // Im Fenster (Punkte), zum Antippen im Simulator
                let f = canvas.convert(v.frame, to: nil)
                return "\(m.id.prefix(8)) bei \(Int(f.midX)),\(Int(f.midY))"
            }.joined(separator: ", ")
            return NSLog("Lücken-Debug: %@", "LaTeX \(isLaTeXDocument), PDF hier \(local); \(st); eigene: [\(mine)]; zu sehen: "
                         + shown.joined(separator: "; ") + buttons)
        case "/gapline":
            guard let y0 = value("y0").flatMap({ Double($0) }), let y1 = value("y1").flatMap({ Double($0) }) else {
                return NSLog("Lücken-Debug: gapline braucht y0 und y1")
            }
            let x = value("x").flatMap { Double($0) } ?? 300
            let line = (start: CGPoint(x: x, y: y0), end: CGPoint(x: x, y: y1))
            NSLog("Lücken-Debug: Linie %@ → %@, erkannt: %@", "\(line.start)", "\(line.end)",
                  GapLine.detect([line.start, CGPoint(x: x, y: (y0 + y1) / 2), line.end], scale: k * canvas.zoomScale) != nil ? "ja" : "nein")
            return gapLineSettled(line, before: (canvas.drawing, k), ended: .distantPast)
        case "/gaptap":
            guard let id = value("id") else { return NSLog("Lücken-Debug: gaptap braucht id") }
            return gapButtonTapped(id, value("kind") == "typeset" ? .typeset : .close)
        case "/gapink":
            // Probeschrift in eine Lücke, als eigene Striche (wie mit dem Pencil geschrieben, sie gehen also auch zum
            // Server): id= (sonst die erste zu sehende Lücke), &lines=N Wellenlinien (Vorgabe 2, höchstens 6)
            let wanted = value("id")
            guard k > 0, let hit = shownGaps().first(where: { wanted == nil || $0.gap.id == wanted }) else {
                return NSLog("Lücken-Debug: gapink: keine Lücke zu sehen")
            }
            let r = hit.rect
            let lines = max(1, min(value("lines").flatMap { Int($0) } ?? 2, 6))
            let toCanvas = CGAffineTransform(scaleX: k, y: k)
            var strokes: [PKStroke] = []
            for line in 0..<lines {
                let y0 = r.minY + 28 + CGFloat(line) * 34
                guard y0 < r.maxY - 10 else { break }
                let points = (0...50).map { i -> PKStrokePoint in
                    let x = CGFloat(i) * 4
                    let p = CGPoint(x: r.minX + 90 + x, y: y0 + 8 * sin(x / 10)).applying(toCanvas)
                    return PKStrokePoint(location: p, timeOffset: Double(i) * 0.01, size: CGSize(width: 3 * k, height: 3 * k),
                                         opacity: 1, force: 1, azimuth: 0, altitude: .pi / 2)
                }
                strokes.append(PKStroke(ink: PKInk(.pen, color: .black),
                                        path: PKStrokePath(controlPoints: points, creationDate: Date())))
            }
            canvas.drawing.strokes.append(contentsOf: strokes)
            return NSLog("Lücken-Debug: gapink: %ld Striche in %@ (y %.0f, h %.0f)", strokes.count, hit.gap.id,
                         Double(r.minY), Double(r.height))
        case "/lassoall":
            return debugLassoAll()
        case "/pkdump":
            // Was PencilKit intern für eine Lasso-Auswahl hat (Wunsch 13.12.: mit zwei Fingern skalieren und drehen),
            // Protokoll „PK-Dump: …“; &filter=wort,wort (Vorgabe select,transform,lasso,drag)
            return DebugPencilKit.dump(canvas: canvas, filter: value("filter"))
        case "/pktrace":
            // Ab jetzt PencilKits Aufrufe rund ums Verformen einer Auswahl im Protokoll („PK-Trace: …“)
            return DebugPencilKit.trace(filter: value("filter"))
        case "/lassoxform":
            return debugLassoTransform(items)
        case "/pinch":
            return debugPinch(items)
        case "/zoom":
            // Zoom der Seite (1 bis 4), etwa um debug/lassoxform bei Zoom 2 zu wiederholen
            let z = value("scale").flatMap { Double($0) }.map { CGFloat($0) } ?? 1
            canvas.setZoomScale(min(max(z, canvas.minimumZoomScale), canvas.maximumZoomScale), animated: false)
            return log("zoom: \(canvas.zoomScale)")
        case "/menu":
            // Die Claude-Einträge im Menü einer Auswahl (Edit, Suggestion nur in LaTeX-Dokumenten)
            return log("menu: " + (isLaTeXDocument ? "LaTeX-Dokument" : "kein LaTeX-Dokument") + ": "
                       + askGroups().map { group in group.map { entry in entry.short }.joined(separator: " ") }
                           .joined(separator: " | "))
        case "/menuextras":
            // Wie am iPad (16.12.): iPadOS legt dem Menü Befehle und nachgeladene Einträge dazu
            InkCanvasView.debugMenuExtras = value("on") != "0"
            return log("menuextras: " + (InkCanvasView.debugMenuExtras ? "an" : "aus"))
        case "/pen":
            // Wie dick die fünf Stufen hier eingestellt werden: PencilKit begrenzt die Breite je Tinte
            let pen = PKInkingTool.InkType.pen.validWidthRange
            let fine = PKInkingTool.InkType.monoline.validWidthRange
            let scale = max(k, 0.5)
            let widths = ToolState.widths.indices.map { i -> String in
                let w = ToolState.widths[i]
                let tool = Self.makeInkingTool(fine: i == ToolState.fineIndex, color: .black, width: w, k: k)
                let name = i == ToolState.fineIndex ? "fein" : "stift"
                return String(format: "%@ %.2f→%.2f", name, Double(w), Double(tool.width / scale))
            }
            let current = (canvas.tool as? PKInkingTool).map {
                String(format: "%@ %.2f", $0.inkType == .monoline ? "fein" : "stift", Double($0.width))
            } ?? "kein Stift"
            return NSLog("Link-Debug: Stift: k %.3f, Stift %.3f…%.2f, Feinstift %.3f…%.2f, Breiten %@, jetzt %@",
                         Double(k), Double(pen.lowerBound), Double(pen.upperBound), Double(fine.lowerBound),
                         Double(fine.upperBound), widths.joined(separator: " "), current)
        case "/ask":
            guard k > 0, let n = value("page").flatMap({ Int($0) }), layout.frames.indices.contains(n) else {
                return log("ask: keine solche Seite")
            }
            let frame = layout.frames[n]
            let toCanvas = CGAffineTransform(scaleX: k, y: k)
            let pageArea = frame.applying(toCanvas)
            var onPage = canvas.drawing.strokes.filter {
                pageArea.contains(CGPoint(x: $0.renderBounds.midX, y: $0.renderBounds.midY))
            }
            if onPage.isEmpty {
                let strokes = debugProbeStrokes(on: frame)
                canvas.drawing.strokes.append(contentsOf: strokes)
                onPage = strokes
            }
            // Ein Lasso als Rechteck um die Schrift der Seite, in Seitenpunkten
            let box = onPage.reduce(CGRect.null) { $0.union($1.renderBounds) }.applying(toPage).insetBy(dx: -16, dy: -16)
            let corners = [CGPoint(x: box.minX, y: box.minY), CGPoint(x: box.maxX, y: box.minY),
                           CGPoint(x: box.maxX, y: box.maxY), CGPoint(x: box.minX, y: box.maxY)]
            lassoPath = LassoPath(points: corners, bounds: box, inkPrint: inkPrint(near: box))
            askClaude(effort: value("effort") ?? "quick", mode: value("mode"),
                      from: SelectionMenuContext(space: nil, sourcePoint: .zero))
            log("ask: Seite \(n), \(onPage.count) Striche")
        case "/spotlasso":
            // Ask per Sprache (19.12.): ein Lasso als Rechteck, wie mit dem Pencil gezogen; vorher debug/tool?mode=lasso&edit.
            // &page= (ab 0, Vorgabe 0), &x=, &y=, &w=, &h= in Seitenpunkten (Vorgabe 120, 160, 220×90). Ohne Striche darin geht
            // die Liste ohne Striche auf (Speak | Ask− Ask Ask+), mit Strichen die Liste der Auswahl; bei offenem Feld zum
            // Sprechen wird es die neue Stelle
            let n = value("page").flatMap { Int($0) } ?? 0
            guard k > 0, layout.frames.indices.contains(n) else { return log("spotlasso: keine solche Seite") }
            let frame = layout.frames[n]
            func number(_ name: String, _ fallback: Double) -> CGFloat { CGFloat(value(name).flatMap { Double($0) } ?? fallback) }
            let x = frame.minX + number("x", 120), y = frame.minY + number("y", 160)
            let w = number("w", 220), h = number("h", 90)
            let corners = [CGPoint(x: x, y: y), CGPoint(x: x + w, y: y), CGPoint(x: x + w, y: y + h), CGPoint(x: x, y: y + h),
                           CGPoint(x: x, y: y)]
            var path: [CGPoint] = []
            for (a, b) in zip(corners, corners.dropFirst()) {
                for i in 0..<24 {
                    let t = CGFloat(i) / 24
                    path.append(CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t))
                }
            }
            path.append(corners[0])
            lassoBegan()
            lassoEnded(path)
            log("spotlasso: Seite \(n), \(Int(x - frame.minX)), \(Int(y - frame.minY)), \(Int(w))×\(Int(h)), "
                + "\(strokesInLasso(LassoPath(points: path, bounds: LassoGeometry.bounds(path), inkPrint: 0), canvas.drawing.strokes).count) Striche darin")
        case "/spot":
            // Die offene Liste (auch die ohne Striche): &choose= wählt einen Eintrag (Kürzel wie „Speak“, „Ask+“); ohne: wo
            // sie liegt und was sie zeigt
            if let title = value("choose") {
                return log("spot: \(title) " + (canvas.debugChooseInPanel(title) ? "gewählt" : "nicht in der Liste"))
            }
            return log("spot: " + (canvas.debugPanelSummary ?? "keine Liste offen"))
        case "/voice":
            // Ask per Sprache (19.12.), ohne Mikrofon prüfen: &script=1 (vor dem Öffnen: kein Mikrofon, der Text kommt von
            // &say=), &start (Feld für das letzte Lasso), &say=…[&pending=…] (als hätte er das gesagt), &lang=de|en,
            // &pause, &resume, &again (neu anfangen), &choose=Ask (ein Eintrag im Feld), &cancel (✕). Danach immer:
            // wo das Feld liegt und was es zeigt. Das Laden eines Sprachmodells nachspielen (21.12., mit &script=1, vor
            // &start): &model=fast|slow|stall|fail (off: aus; jedes model= fängt das Nachspielen neu an),
            // &fallback=0|1 (ob der ältere Erkenner einspringen kann), &stall=<s> (ohne Fortschritt aufgeben nach)
            let vlog: (String) -> Void = { NSLog("Sprache-Debug: %@", $0) }
            if let script = value("script") { VoiceInput.debugScripted = script != "0" }
            if let model = value("model") {
                VoiceInput.debugModel = model == "off" ? nil : model
                VoiceInput.debugResetModels()
            }
            if let fallback = value("fallback") { VoiceInput.debugFallback = fallback != "0" }
            if let stall = value("stall") { VoiceInput.debugStall = Double(stall) }
            if has("start") {
                guard let lasso = lassoPath else { return vlog("start: kein Lasso (erst debug/spotlasso)") }
                beginVoice(lasso)
            }
            if let said = value("say") { voice?.input.debugSay(said, pending: value("pending") ?? "") }
            if let lang = value("lang") { voice?.input.setLanguage(lang == "en" ? .english : .german) }
            if has("pause") { voice?.input.pause() }
            if has("resume") { voice?.input.resume() }
            if has("again") { voice?.input.startOver() }
            if let title = value("choose") {
                vlog("choose: \(title) " + ((voice?.panel.debugChoose(title) ?? false) ? "gewählt" : "nicht im Feld"))
            }
            if has("cancel") { endVoice() }
            // Nach dieser Runde (das Feld legt sich, der Text erscheint)
            DispatchQueue.main.async { [weak self] in
                guard let self else { return }
                vlog("state: " + (self.voice.map {
                    $0.panel.debugSummary + ", Erkenner \($0.input.debugEngineName)" + ($0.sending ? ", sendet" : "")
                } ?? "kein Feld") + ", Skript \(VoiceInput.debugScripted ? "an" : "aus")"
                     + ", Modell \(VoiceInput.debugModel ?? "echt")")
            }
        case "/infinity":
            guard k > 0, let n = value("page").flatMap({ Int($0) }), layout.frames.indices.contains(n) else {
                return log("infinity: keine solche Seite")
            }
            let frame = layout.frames[n]
            let cx = frame.minX + CGFloat(value("x").flatMap { Double($0) } ?? 200)
            let cy = frame.minY + CGFloat(value("y").flatMap { Double($0) } ?? 200)
            let half = CGFloat(value("w").flatMap { Double($0) } ?? 80) / 2
            let rot = CGFloat(value("rot").flatMap { Double($0) } ?? 0) * .pi / 180
            // Liegende Acht (Gerono), in der Mitte begonnen, wie mit dem Pencil gezogen (Seitenpunkte)
            let path = (0...240).map { i -> CGPoint in
                let t = CGFloat(i) / 240 * 2 * .pi
                let x = half * sin(t), y = half * sin(t) * cos(t)
                return CGPoint(x: cx + x * cos(rot) - y * sin(rot), y: cy + x * sin(rot) + y * cos(rot))
            }
            lassoBegan()
            lassoEnded(path)
            log("infinity: Seite \(n), Mitte \(Int(cx - frame.minX)), \(Int(cy - frame.minY)), Breite \(Int(2 * half))")
        case "/photos":
            // Text von Fotos ohne Kamera (Simulator): &n=2 Zettel mit Schreibschrift, dann wie nach dem Scanner die
            // Bitte, auf die Stelle zu tippen; &cancel bricht ab (wie „Cancel“). Vortragsmodus: &board Fotos einer Tafel
            // statt Zettel (in Walters App wie der Abschnitt „Board or Slides in a Talk“; in Mathias' App sind alle Fotos
            // aus einem Vortrag), &end gleich ans Ende (wie mit Talk Mode)
            if has("cancel") {
                cancelPhotoPlacement()
                return log("photos: abgebrochen")
            }
            let n = value("n").flatMap { Int($0) } ?? 2
            let talk = !Edition.isWalter || has("board")
            let end = has("end") && talk
            // &stalepv: Die Frage trägt einen älteren Seitenstand (der Server lehnt sie dann zuerst ab)
            if has("stalepv") { debugStalePhotoPV = true }
            photosTaken(has("board") ? PaperPhotos.boardSamples(n) : PaperPhotos.samples(n), atEnd: end, talk: talk)
            log("photos: \(n) \(has("board") ? "Tafelfotos" : "Zettel")\(talk ? " (Vortrag)" : "")\(end ? ", ans Ende" : "")")
        case "/photoend":
            // Vortragsmodus: wie „At the End“ neben der Bitte
            guard photoPlacement != nil else { return log("photoend: keine Fotos") }
            guard photoTalk else { return log("photoend: Fotos von Zetteln, kein „At the End“") }
            placePendingPhotosAtEnd()
            log("photoend: ans Ende")
        case "/phototap":
            // Antippen der Stelle für den Text von Fotos: &page=0&x=100&y=200 (Seitenpunkte auf der Seite)
            guard let photos = photoPlacement else { return log("phototap: keine Fotos") }
            guard k > 0, let n = value("page").flatMap({ Int($0) }), layout.frames.indices.contains(n) else {
                return log("phototap: keine solche Seite")
            }
            let frame = layout.frames[n]
            let x = frame.minX + CGFloat(value("x").flatMap { Double($0) } ?? 100)
            let y = frame.minY + CGFloat(value("y").flatMap { Double($0) } ?? 200)
            if has("stalepv") { debugStalePhotoPV = true }
            placePhotoText(photos, at: CGPoint(x: x, y: y), vortrag: photoTalk ? "stelle" : nil)
            log("phototap: Seite \(n), \(Int(x - frame.minX)), \(Int(y - frame.minY))\(photoTalk ? " (Vortrag)" : "")")
        case "/card":
            guard let id = pick() else { return log("card: keine Frage") }
            showAnswer(id)
            log("card: \(id)")
        case "/strike":
            return debugStrike(items)
        case "/undo":
            // „Undo Edit“ wie in der Karte (&ask=<id>|first|last), ohne zu tippen; `&lasso`: wie der Eintrag im
            // Lasso-Menü (die Stelle des letzten Lassos, sonst der letzte Auftrag)
            if has("lasso") {
                undoLastEdit()
                return log("undo: wie im Lasso-Menü, Kandidat \(undoCandidate(near: lassoPath?.bounds)?.id.prefix(8) ?? "keiner")")
            }
            guard let id = pick(), let ask = sync.asks.ask(doc.id, id) else { return log("undo: keine Frage") }
            log("undo: \(id.prefix(8)) \(ask.canUndo ? "lässt sich zurücknehmen" : "lässt sich nicht zurücknehmen"), "
                + "LaTeX \(isLaTeXDocument ? "ja" : "nein")")
            let docID = doc.id, store = sync.asks
            Task { @MainActor in
                let problem = await store.undo(docID, id)
                log("undo: \(id.prefix(8)) \(problem.map { "ging nicht: \($0)" } ?? "angenommen")")
            }
        case "/delete":
            guard let id = pick() else { return log("delete: keine Frage") }
            sync.asks.delete(doc.id, id)
            log("delete: \(id)")
        case "/clearmarks":
            // Wie „Remove Claude's Marks“ (lang auf den Radierer); &undo: eine Sekunde danach Rückgängig wie ↶ in der
            // Leiste, &redo: noch eine Sekunde danach Wiederholen wie ↷. Die sichtbaren Markierungen erst kurz danach
            // gezählt: Die Leinwand zeichnet sie über receive(on: main) einen Schritt später neu (RC-Runde 18.12.)
            let report: (String) -> Void = { [weak self] text in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    guard let self else { return }
                    log("clearmarks: \(text), \(self.askOverlay.subviews.count) Markierungen zu sehen")
                }
            }
            let result = removeClaudeMarks()
            report("\(result.removed) weggeräumt, \(result.waiting) warten noch")
            guard has("undo") else { break }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
                guard let self else { return }
                self.undo()
                report("Rückgängig")
                guard has("redo") else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in
                    guard let self else { return }
                    self.redo()
                    report("Wiederholen")
                }
            }
        case "/carddelete", "/notedelete":
            // Dieselben Closures wie in der Karte (showAnswer): debug/delete oben löscht nur, ohne dass die Karte sich
            // selbst schließt, und stellt so nicht ganz nach, was ihr Menü tut (laut Meldung vom 27.11. ging in 171
            // nach dem Entfernen einer Notiz der Editor zu; im Simulator schloss 171 ihn, wenn debug/delete die Frage
            // der mit debug/card geöffneten Karte löschte, nicht aber bei „Diese Notiz entfernen“ von Hand, 28.11.)
            guard let id = pick(), sync.asks.ask(doc.id, id) != nil else { return log("\(url.path): keine Frage") }
            let removeNote = url.path == "/notedelete"
            let n = value("note").flatMap { Int($0) } ?? 0
            let placed = notesOverlay.placed.first { $0.ask == id && $0.index == n }
            if removeNote, placed == nil { return log("notedelete: keine Notiz \(n) an \(id.prefix(8))") }
            let opens = answerCard == nil
            if opens || answerCard?.model.askID != id || (removeNote && answerCard?.model.note != placed?.note) {
                // Wie Antippen der Notiz mit dem Finger (nur dann bietet die Karte „Diese Notiz entfernen“), sonst wie
                // Antippen der Markierung
                showAnswer(id, note: removeNote ? placed : nil)
            }
            let wait: Double = opens ? 1 : 0
            DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in
                guard let self, let card = self.answerCard else { return log("\(url.path): keine Karte offen") }
                if removeNote, let placed {
                    card.model.onDeleteNote(id, placed.note)
                } else {
                    card.model.onDelete(id)
                }
                log("\(url.path): \(id.prefix(8)) ausgeführt, Karte geht zu: \(card.isBeingDismissed ? "ja" : "nein")")
                DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
                    let editor = self.map { $0.viewIfLoaded?.window != nil ? "offen" : "zu (nicht im Fenster)" }
                        ?? "zu (Leinwand freigegeben)"
                    log("\(url.path) nach 1,5 s: Editor \(editor), Karte \(self?.answerCard == nil ? "zu" : "offen")")
                }
            }
        case "/markask":
            guard k > 0, let n = value("page").flatMap({ Int($0) }), layout.frames.indices.contains(n) else {
                return log("markask: keine solche Seite")
            }
            func number(_ name: String, _ fallback: Double) -> Double {
                guard let v = value(name).flatMap({ Double($0) }), v.isFinite, abs(v) < 1e5 else { return fallback }
                return v
            }
            let anchor = AskAnchor(page: n, x: number("x", 300), y: number("y", 200), w: max(number("w", 160), 0),
                                   h: max(number("h", 40), 0))
            let ask = Ask(id: UUID().uuidString, status: "answered", anchor: anchor, pv: currentPagesVersion,
                          effort: "quick", created: Date().timeIntervalSince1970,
                          answer: "Test answer (debug/markask)", from: "debug")
            sync.asks.add(doc.id, ask)
            log("markask: \(ask.id.prefix(8)) auf Seite \(n) bei \(Int(anchor.x)), \(Int(anchor.y))")
        case "/markmove":
            guard let id = pick(), let mark = askOverlay.view(for: id) else { return log("markmove: keine Markierung") }
            if has("reset") {
                sync.asks.moveMark(doc.id, id, to: nil)
                log("markmove: \(id.prefix(8)) zurück an den gewohnten Platz")
            } else {
                let dx = value("dx").flatMap { Double($0) }.map { CGFloat($0) } ?? 0
                let dy = value("dy").flatMap { Double($0) }.map { CGFloat($0) } ?? 60
                let before = mark.frame
                let center = CGPoint(x: mark.center.x + dx, y: mark.center.y + dy)
                askOverlay.lift(id)
                askOverlay.move(id, center: center)
                dropMark(id, center: center)
                log("markmove: \(id.prefix(8)) von \(before) nach \(mark.frame)")
            }
        case "/dismissprobe":
            _ = Self.dismissProbe
            return log("dismissprobe: an")
        case "/pages":
            let done: (String?) -> Void = { log("pages: \($0 ?? "ok")") }
            if let n = value("delete").flatMap({ Int($0) }) {
                deletePages([n], done: done)
            } else if let n = value("insert").flatMap({ Int($0) }) {
                insertBlankPage(at: n, done: done)
            } else if has("undo") {
                undoPageChange(done: done)
            } else if has("done") {
                discardPageUndo()
                log("pages: Rückgängig verworfen")
            }
        case "/setdrawing":
            // Hebt das Setzen der Zeichnung (wie beim Einfügen fremder Striche) PencilKits Lasso-Auswahl auf? Nur die
            // Zeichnung, ohne die Liste der Auswahl zu schließen (das täte setDrawing): danach Foto, ob die gestrichelte
            // Auswahl noch da ist
            settingDrawing = true
            canvas.drawing = canvas.drawing
            settingDrawing = false
            return log("setdrawing: Zeichnung neu gesetzt, \(canvas.drawing.strokes.count) Striche")
        case "/state":
            break
        default:
            log("unbekannter Befehl \(url.path)")
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self else { return }
            let state = self.sync.asks.asks(self.doc.id).map { a in
                "\(a.id.prefix(8)) \(a.status) Seite \(a.anchor.page) pv \(a.pv)"
                    + (a.mode.map { " \($0)" } ?? "") + (a.vortrag.map { " vortrag \($0)" } ?? "")
                    + (a.hidden == true ? " versteckt" : "") + (a.deleting == true ? " löscht" : "")
                    + (a.cleared == true ? " weggeräumt" : "")
                    + (a.moved == true ? " verschoben" : "") + (a.localNote.map { " (\($0))" } ?? "")
                    + (a.markAt.flatMap { $0.count == 2 ? " Blase \(Int($0[0])), \(Int($0[1]))" : nil } ?? "")
                    + (a.undo.map { " undo \($0)" } ?? "") + (a.undone != nil ? " zurückgenommen" : "")
                    + (a.undoError.map { " undoError (\($0))" } ?? "")
                    + (a.gesprochen.map { " gesprochen „\($0.prefix(60))“" } ?? "")
            }
            log("Stand: pv \(self.currentPagesVersion), \(self.layout.frames.count) Seiten, "
                + "\(self.askOverlay.subviews.count) Markierungen: " + state.joined(separator: "; "))
        }
    }

    /// - `debug/roll?deg=40&n=4&ms=200&move=0`: Pencil Pro im Schweben gedreht (der Simulator kennt keinen Rollwinkel):
    ///   n Drehungen zu je deg Grad im Wechsel, jede ms Millisekunden lang, 120 Werte je Sekunde; die Spitze wandert
    ///   dabei move Punkte nach rechts. `&around`: um die Ruhelage (+deg, −deg, +deg, …) statt 0, deg, 0, …
    ///   `&hover=2500`: danach so viele Millisekunden still weiter schweben (der Rest der Drehungen darf auch dann nicht
    ///   noch einmal zählen). Geht durch dieselbe Zählung wie das Schweben und schaltet wie dort um. Protokoll
    ///   „Rolle-Debug: …“: wie oft erkannt, und kurz danach das Werkzeug
    private func debugRoll(_ items: [URLQueryItem]) {
        // Nur endliche Werte in vernünftigen Grenzen (Int(Double) bräche bei nan oder 1e300 ab)
        func number(_ name: String, _ fallback: Double, _ range: ClosedRange<Double>) -> Double {
            guard let v = items.first(where: { $0.name == name })?.value.flatMap({ Double($0) }), v.isFinite else {
                return fallback
            }
            return min(max(v, range.lowerBound), range.upperBound)
        }
        let deg = number("deg", 40, -360...360), ms = number("ms", 200, 10...5000), move = number("move", 0, -2000...2000)
        let n = Int(number("n", 4, 0...100)), hover = number("hover", 0, 0...10_000)
        let around = items.contains { $0.name == "around" }
        let steps = max(Int((ms / 1000 * 120).rounded()), 1)
        let x0 = Double(view.bounds.midX), y = Double(view.bounds.midY)
        var time = CACurrentMediaTime()
        var hits = 0
        var angle = 0.0, x = x0
        roll.reset()
        for i in 0..<n {
            let low = around ? -deg : 0.0
            let from = i == 0 ? 0.0 : (i % 2 == 0 ? low : deg), to = i % 2 == 0 ? deg : low
            for s in 1...steps {
                time += 1.0 / 120
                let u = Double(s) / Double(steps)
                angle = (from + (to - from) * (1 - cos(Double.pi * u)) / 2) * Double.pi / 180
                x = x0 + move * (Double(i) + u) / Double(n)
                if roll.add(roll: angle, time: time, x: x, y: y) {
                    hits += 1
                    rolled(at: CGPoint(x: x, y: y))
                }
            }
        }
        for _ in 0..<Int((hover / 1000 * 120).rounded()) {
            time += 1.0 / 120
            if roll.add(roll: angle, time: time, x: x, y: y) {
                hits += 1
                rolled(at: CGPoint(x: x, y: y))
            }
        }
        roll.reset()
        NSLog("Rolle-Debug: %ld Drehungen zu %.0f°%@ je %.0f ms, Spitze %.0f Punkte%@: erkannt %ld×", n, deg,
              around ? " um die Ruhelage" : "", ms, move, hover > 0 ? ", dann \(Int(hover)) ms schwebend" : "", hits)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            guard let self else { return }
            let tool = self.lasso ? "Lasso" : self.erasing ? "Radierer" : self.pointing ? "Zeigestift" : "Stift"
            NSLog("Rolle-Debug: Werkzeug jetzt %@ (PencilKit: %@)", tool, String(describing: type(of: self.canvas.tool)))
        }
    }

    /// - `debug/link`: alle Links des PDFs ins Protokoll; `&show` zeichnet sie rot auf die Seiten und ihre Ziele grün
    ///   (noch einmal `&show` nimmt das weg); `&scroll=N` springt vorher zu Seite N (ab 0)
    /// - `debug/link?page=N&index=K`: Vorschau des K-ten Links auf Seite N (beide ab 0), wie nach dem Halten
    /// - `…&hold=S`: wie der Radierer: aufsetzen, S Sekunden still halten, abheben; `&ink` legt vorher einen Probestrich
    ///   über den Link (wird er radiert oder nicht?); `&move=D` bewegt ihn nach 0,3 s um D Bildschirmpunkte nach rechts
    /// - `debug/link?close`: Vorschau schließen (wie Antippen daneben)
    private func debugLink(_ items: [URLQueryItem]) {
        func value(_ name: String) -> String? { items.first { $0.name == name }?.value }
        func has(_ name: String) -> Bool { items.contains { $0.name == name } }
        let log: (String) -> Void = { NSLog("Link-Debug: %@", $0) }
        if has("close") {
            if let preview = linkPreview { Self.dismissStack(from: preview, animated: false) }
            return log("geschlossen")
        }
        if has("safari") {
            // Was „In Safari öffnen“ jetzt öffnen würde, ohne Safari zu starten
            guard let web = linkPreview as? WebPreviewController else { return log("kein Webfenster") }
            return log("Safari bekäme \(web.safariTarget.absoluteString)")
        }
        if let n = value("scroll").flatMap({ Int($0) }) { scrollToPage(n) }
        guard let spots = linkSpots else {
            loadLinksIfNeeded()
            guard linkScan != nil else { return log("kein PDF") }
            // Sobald die Links gelesen sind, noch einmal (ohne noch einmal zu springen)
            let rest = items.filter { $0.name != "scroll" }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in self?.debugLink(rest) }
            return log("Links werden gelesen …")
        }
        let summary = spots.enumerated().filter { !$0.element.isEmpty }.prefix(12).map { i, links -> String in
            let list = links.map { l -> String in
                let goal: String
                switch l.goal {
                case .place(let target): goal = "S\(target.page)@" + (target.y.map { "\(Int($0))" } ?? "oben")
                case .web(let url): goal = url.absoluteString
                }
                return "(\(Int(l.rect.minX)),\(Int(l.rect.minY)) \(Int(l.rect.width))x\(Int(l.rect.height)))→" + goal
            }
            return "S\(i): " + list.joined(separator: " ")
        }
        log("\(spots.reduce(0) { $0 + $1.count }) Links auf \(spots.count) Seiten: " + summary.joined(separator: "; "))
        if has("show") { toggleLinkOverlay(spots) }
        guard let page = value("page").flatMap({ Int($0) }) else { return }
        let index = value("index").flatMap { Int($0) } ?? 0
        guard k > 0, spots.indices.contains(page), spots[page].indices.contains(index),
              layout.frames.indices.contains(page) else { return log("kein solcher Link") }
        let spot = spots[page][index]
        let frame = layout.frames[page]
        let s = k * canvas.zoomScale
        // Mitte des Links: in der Leinwand (Scroll-Koordinaten) und in der Ansicht
        let p = CGPoint(x: (frame.minX + spot.rect.midX) * s, y: (frame.minY + spot.rect.midY) * s)
        let v = canvas.convert(p, to: view)
        guard let hold = value("hold").flatMap({ Double($0) }) else {
            let target: LinkTarget
            switch spot.goal {
            case .web(let url):
                presentWebPreview(url, at: v)
                return log("Webseite \(LinkPreview.secure(url).absoluteString), Fenster \(linkPreview != nil)")
            case .place(let place):
                target = place
            }
            let images = renderLinkPreview(target)
            Task { [weak self] in
                guard let content = await images.value, let self else { return }
                self.presentLinkPreview(content, target: target, at: v)
                let y = target.y.map { "\(Int($0))" } ?? "oben"
                let parts = content.slices.map { "S\($0.page) \(Int($0.top))–\(Int($0.bottom))" }.joined(separator: ", ")
                let sizes = content.images.map { "\(Int($0.size.width))x\(Int($0.size.height))" }.joined(separator: ", ")
                log("Vorschau: Seite \(target.page), y \(y), Stücke \(parts), Bilder \(sizes), "
                    + "Fenster \(self.linkPreview != nil)")
            }
            return
        }
        if has("ink") {
            // Probestrich quer über den Link
            let toCanvas = CGAffineTransform(scaleX: k, y: k)
            let y = frame.minY + spot.rect.midY
            let points = (0...20).map { i -> PKStrokePoint in
                let x = frame.minX + spot.rect.minX - 6 + (spot.rect.width + 12) * CGFloat(i) / 20
                return PKStrokePoint(location: CGPoint(x: x, y: y).applying(toCanvas), timeOffset: Double(i) * 0.01,
                                     size: CGSize(width: 3 * k, height: 3 * k), opacity: 1, force: 1, azimuth: 0,
                                     altitude: .pi / 2)
            }
            canvas.drawing.strokes.append(PKStroke(ink: PKInk(.pen, color: .red),
                                                   path: PKStrokePath(controlPoints: points, creationDate: Date())))
        }
        // Wie der Radierer in handleErase: aufsetzen …
        let before = canvas.drawing.strokes.count
        usingTool = true
        eraseStart = canvas.drawing
        lastErasePoint = nil
        linkPreviewTouch = false
        cancelLinkPresentation()
        moveCursor(to: v)
        let waits = beginLinkHold(at: p, viewPoint: v)
        if !waits { erase(at: p) }
        log("aufgesetzt auf Seite \(page) Link \(index), wartet: \(waits)")
        // … vielleicht bewegen …
        let move = value("move").flatMap { Double($0) }.map { CGFloat($0) }
        let v2 = CGPoint(x: v.x + (move ?? 0), y: v.y)
        let end = move == nil ? p : canvas.convert(v2, from: view)
        if let move {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
                guard let self else { return }
                self.moveCursor(to: v2)
                self.eraseMoved(to: end, viewPoint: v2)
                log("bewegt um \(move) Punkte, wartet noch: \(self.linkHold != nil)")
            }
        }
        // … abheben
        DispatchQueue.main.asyncAfter(deadline: .now() + hold) { [weak self] in
            guard let self else { return }
            if self.linkHold != nil { self.endLinkHold(erasingTo: end) }
            let previewed = self.linkPreviewTouch
            self.linkPreviewTouch = false
            self.usingTool = false
            self.lastToolEnd = Date()
            self.eraseStart = nil
            self.lastErasePoint = nil
            self.eraserCursor.isHidden = true
            self.applyPendingWhenIdle()
            log("abgehoben nach \(hold) s: Vorschau \(previewed), Striche \(before) → \(self.canvas.drawing.strokes.count)")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self] in
                log("Fenster offen: \(self?.linkPreview != nil)")
            }
        }
    }

    /// Rote Rahmen um die Links in das Dokument, orange um die ins Internet, grüne Striche an den Zielen (in den Seiten,
    /// unter der Tinte)
    private func toggleLinkOverlay(_ spots: [[LinkSpot]]) {
        if let old = pagesView.layer.sublayers?.first(where: { $0.name == "link-debug" }) {
            old.removeFromSuperlayer()
            return
        }
        let links = UIBezierPath(), webLinks = UIBezierPath(), targets = UIBezierPath()
        for (i, list) in spots.enumerated() where layout.frames.indices.contains(i) {
            let frame = layout.frames[i]
            for spot in list {
                let box = UIBezierPath(rect: spot.rect.offsetBy(dx: frame.minX, dy: frame.minY))
                guard case .place(let target) = spot.goal else {
                    webLinks.append(box)
                    continue
                }
                links.append(box)
                guard layout.frames.indices.contains(target.page) else { continue }
                let f = layout.frames[target.page]
                let y = f.minY + (target.y ?? 0)
                targets.move(to: CGPoint(x: f.minX, y: y))
                targets.addLine(to: CGPoint(x: f.minX + 80, y: y))
            }
        }
        let overlay = CALayer()
        overlay.name = "link-debug"
        overlay.frame = pagesView.bounds
        let red = CAShapeLayer()
        red.path = links.cgPath
        red.fillColor = nil
        red.strokeColor = UIColor.red.cgColor
        red.lineWidth = 1
        let orange = CAShapeLayer()
        orange.path = webLinks.cgPath
        orange.fillColor = nil
        orange.strokeColor = UIColor.systemOrange.cgColor
        orange.lineWidth = 1.5
        let green = CAShapeLayer()
        green.path = targets.cgPath
        green.fillColor = nil
        green.strokeColor = UIColor.systemGreen.cgColor
        green.lineWidth = 3
        overlay.addSublayer(red)
        overlay.addSublayer(orange)
        overlay.addSublayer(green)
        pagesView.layer.addSublayer(overlay)
    }

    /// `debug/dismissprobe`: einmal eingesetzt, bleibt bis zum Ende der App
    private static let dismissProbe: Void = installDismissProbe()

    /// Schreibt jedes dismiss eines View-Controllers ins Protokoll: Empfänger, was er zeigt, ob das schon zugeht, wer
    /// ihn zeigt, und die Aufrufer. So zeigt sich im Simulator, wer den Editor schließt (die App oder UIKit selbst),
    /// soweit es über diese Methode geht: Wege in UIKit oder SwiftUI an ihr vorbei sieht die Probe nicht
    private static func installDismissProbe() {
        let sel = #selector(UIViewController.dismiss(animated:completion:))
        guard let method = class_getInstanceMethod(UIViewController.self, sel) else { return }
        // Der Abschluss-Block geht unverändert weiter, darum nur als Objekt getippt
        typealias Original = @convention(c) (AnyObject, Selector, Bool, AnyObject?) -> Void
        let original = unsafeBitCast(method_getImplementation(method), to: Original.self)
        let replacement: @convention(block) (AnyObject, Bool, AnyObject?) -> Void = { me, animated, completion in
            let name: (UIViewController?) -> String = { $0.map { "\(type(of: $0))" } ?? "keiner" }
            let vc = me as? UIViewController
            let shown = vc?.presentedViewController
            NSLog("Asks-Debug: Dismiss-Probe: %@.dismiss(animated: %@) zeigt %@ (geht schon zu %@), geht selbst zu %@, gezeigt von %@\n%@",
                  name(vc), animated ? "ja" : "nein", name(shown), shown?.isBeingDismissed == true ? "ja" : "nein",
                  vc?.isBeingDismissed == true ? "ja" : "nein", name(vc?.presentingViewController),
                  Thread.callStackSymbols.prefix(40).joined(separator: "\n"))
            original(me, sel, animated, completion)
        }
        method_setImplementation(method, imp_implementationWithBlock(replacement))
    }
}
#endif

// MARK: Lücken in LaTeX-Dokumenten (Wunsch 6.12., Gaps.swift)

extension CanvasController {
    /// Stand der Lücken holen (nach dem Öffnen, einem Hinweis über den WebSocket, einer neuen Verbindung). Nur in
    /// Dokumenten, die der Mac aus LaTeX setzt; ein älterer Server kennt keine Lücken (404): dann nichts
    fileprivate func refreshGaps() {
        guard doc.kind == .pdf, k > 0, sync.isConfigured, isLaTeXDocument else { return }
        gapFetch?.cancel()
        let engine = sync, id = doc.id
        gapFetch = Task { [weak self] in
            guard let state = try? await engine.gapState(id), !Task.isCancelled else { return }
            self?.applyGapState(state)
        }
    }

    fileprivate func applyGapState(_ state: GapState) {
        // Eine ältere Antwort, die erst nach einer neueren ankam
        if let old = gapState, old.v > state.v { return }
        gapState = state
        for op in state.ops where op.status == "fehler" && !gapFailuresShown.contains(op.id) {
            gapFailuresShown.insert(op.id)
            // Nur ein Auftrag dieses Geräts meldet sich hier (und wird danach weggeräumt)
            guard gapLocal.removeValue(forKey: op.id) != nil else { continue }
            onFlashTimed(op.note ?? "The Mac could not change this space", 3.5)
            let engine = sync, id = doc.id, opId = op.id
            Task { _ = try? await engine.gapOpDelete(id, id: opId) }
        }
        reloadGapMarks()
    }

    /// Streifen und Knöpfe neu (nach neuem Stand, neuen Seiten, Zoom, Werkzeug); `fetch`: vorher den Stand holen
    fileprivate func reloadGapMarks(fetch: Bool = false) {
        guard k > 0 else { return }
        // Noch nie geholt (auch wenn das Öffnen vor dem ersten Maßstab kam)
        if fetch || (gapState == nil && gapFetch == nil) { refreshGaps() }
        gapOverlay.set(gapMarksNow(), editable: !viewOnly)
        gapOverlay.layout(scale: k * canvas.zoomScale)
        // Die Knöpfe über der Tinte, gleich unter den Sprechblasen
        if gapOverlay.controls.superview === canvas, askOverlay.superview === canvas {
            canvas.insertSubview(gapOverlay.controls, belowSubview: askOverlay)
        }
    }

    /// Was jetzt an Lücken zu sehen ist: laufende Aufträge als Streifen mit Text, die gesetzten Lücken des PDFs, das hier
    /// liegt (der Mac meldet ihre Lagen je PDF), mit „Typeset“ oder „×“. Räumt eigene Aufträge weg, deren Ergebnis da ist
    private func gapMarksNow() -> [GapMark] {
        let frames = layout.frames
        guard doc.kind == .pdf, !frames.isEmpty, gapState != nil || !gapLocal.isEmpty else { return [] }
        let state = gapState
        let localDV = store.documents.first { $0.id == doc.id }?.pdfVersion ?? 0
        // Laufende Aufträge: vom Server (auch die anderer Geräte) und eigene, die er noch nicht kennt oder deren
        // Ergebnis hier noch fehlt (das neue PDF ist noch nicht da; höchstens 3 Minuten)
        var running: [(id: String, op: LocalGapOp)] = []
        let serverOps = state?.ops ?? []
        for op in serverOps where op.status == "open" {
            running.append((op.id, gapLocal[op.id] ?? LocalGapOp(op: op.op, page: op.page, y: op.y, h: op.h, gap: op.gap)))
        }
        let known = Set(serverOps.map(\.id))
        for (id, op) in gapLocal where !known.contains(id) {
            if op.acked, localDV >= (state?.dv ?? 0) || Date().timeIntervalSince(op.sent) > 180 {
                gapLocal[id] = nil
                continue
            }
            running.append((id, op))
        }
        var busy: [String: String] = [:]
        var marks: [GapMark] = []
        for (id, op) in running {
            switch op.op {
            case "open":
                guard let page = op.page, frames.indices.contains(page), let y = op.y, let h = op.h else { continue }
                let f = frames[page]
                marks.append(GapMark(id: id, rect: CGRect(x: f.minX, y: f.minY + y, width: f.width, height: h),
                                     kind: .busy("Making space …")))
            case "close":
                if let g = op.gap { busy[g] = "Closing …" }
            default:
                if let g = op.gap { busy[g] = "Resizing …" }
            }
        }
        // Typeset an einer Lücke läuft noch
        for ask in sync.asks.asks(doc.id) where ask.mode == "typeset" && ask.isWaiting && ask.isVisible {
            if let g = ask.luecke { busy[g] = "Typesetting …" }
        }
        if let state, state.dv == localDV {
            for g in state.gaps where frames.indices.contains(g.page) {
                let f = frames[g.page]
                let rect = CGRect(x: f.minX, y: f.minY + g.y, width: f.width, height: max(g.h, 4))
                let kind: GapMark.Kind = busy[g.id].map { GapMark.Kind.busy($0) } ?? .ready(ink: inkInGap(rect).count > 0)
                marks.append(GapMark(id: g.id, rect: rect, kind: kind))
            }
        }
        return marks
    }

    /// Die gesetzten Lücken, die hier zu sehen sind, mit ihrem Rechteck (Seitenpunkte, alle Seiten untereinander)
    private func shownGaps() -> [(gap: GapInfo, rect: CGRect)] {
        let frames = layout.frames
        let localDV = store.documents.first { $0.id == doc.id }?.pdfVersion ?? 0
        guard let state = gapState, state.dv == localDV else { return [] }
        return state.gaps.compactMap { g in
            guard frames.indices.contains(g.page) else { return nil }
            let f = frames[g.page]
            return (g, CGRect(x: f.minX, y: f.minY + g.y, width: f.width, height: max(g.h, 4)))
        }
    }

    /// Die Lücke, in der die Handschrift `rect` (Seitenpunkte) mit ihrer Mitte steht
    fileprivate func gapID(containing rect: CGRect) -> String? {
        let mid = CGPoint(x: rect.midX, y: rect.midY)
        return shownGaps().first { $0.rect.contains(mid) }?.gap.id
    }

    /// Handschrift in einer Lücke: Striche, deren Mitte in ihr liegt, und wie weit die unterste unter die Oberkante reicht
    private func inkInGap(_ rect: CGRect) -> (count: Int, bottom: CGFloat) {
        guard k > 0 else { return (0, 0) }
        let area = rect.applying(CGAffineTransform(scaleX: k, y: k))
        var count = 0
        var bottom: CGFloat = 0
        for stroke in canvas.drawing.strokes {
            let b = stroke.renderBounds
            guard b.maxY >= area.minY, b.minY <= area.maxY, b.midY >= area.minY, b.midY <= area.maxY else { continue }
            count += 1
            bottom = max(bottom, b.maxY / k - rect.minY)
        }
        return (count, bottom)
    }

    /// Nach dem Schreiben: Steht jetzt Handschrift in einer Lücke (oder keine mehr), wechselt ihr Knopf. Gesammelt, nur
    /// wenn es Lücken gibt
    fileprivate func gapInkChanged() {
        guard !gapOverlay.isEmpty else { return }
        gapInkCheck?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.reloadGapMarks() }
        gapInkCheck = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: work)
    }

    /// Gerade Linie des Lassos: PencilKit ist fertig. Hat der Weg Striche verschoben (er begann in einer Auswahl und zog
    /// sie mit), war er keine Linie für eine Lücke. Wie beim ∞ höchstens 1,5 s warten, solange das Lasso noch arbeitet
    fileprivate func gapLineSettled(_ line: (start: CGPoint, end: CGPoint), before: (drawing: PKDrawing, k: CGFloat),
                                    ended: Date) {
        let late = Date().timeIntervalSince(ended) >= 1.5
        if !late, lassoTracker.isTracking || toolBusy {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
                self?.gapLineSettled(line, before: before, ended: ended)
            }
            return
        }
        guard k > 0, !viewOnly,
              !Self.strokesMoved(before: before.drawing, kBefore: before.k, now: canvas.drawing, k: k) else { return }
        let down = line.end.y > line.start.y
        let length = abs(line.end.y - line.start.y)
        // In einer Lücke (oder knapp daneben): nach unten größer, nach oben kleiner
        if let hit = shownGaps().first(where: { $0.rect.insetBy(dx: -40, dy: -16).contains(line.start) }) {
            if down {
                resizeGap(hit.gap, to: hit.gap.h + length)
            } else {
                shrinkGap(hit.gap, rect: hit.rect, by: length)
            }
            return
        }
        guard down else {
            if length >= 60 { onFlashTimed("To make space, draw the line downwards", 2) }
            return
        }
        openGap(at: line.start, height: length)
    }

    /// Platz an der Stelle `p` (Seitenpunkte): Der Mac öffnet ihn unter der Zeile, in der `p` liegt (sonst der letzten
    /// darüber), `height` Seitenpunkte hoch
    private func openGap(at p: CGPoint, height: CGFloat, button: Bool = false) {
        guard !layout.frames.isEmpty else { return }
        let page = layout.page(at: p.y)
        let frame = layout.frames[page]
        let y = min(max(p.y - frame.minY, 0), frame.height)
        let h = min(max(height, 24), 3000)
        var body: [String: Any] = ["op": "open", "page": page, "y": Double(y), "h": Double(h), "pv": currentPagesVersion]
        if button { body["knopf"] = true }
        sendGapOp(body, LocalGapOp(op: "open", page: page, y: y, h: h))
    }

    private func resizeGap(_ gap: GapInfo, to height: CGFloat) {
        let h = min(max(height, 12), 3000)
        sendGapOp(["op": "resize", "gap": gap.id, "h": Double(h)], LocalGapOp(op: "resize", h: h, gap: gap.id))
    }

    /// Nach oben in der Lücke: kleiner, nie unter die Handschrift darin; leer und fast ganz weg: zu
    private func shrinkGap(_ gap: GapInfo, rect: CGRect, by length: CGFloat) {
        let ink = inkInGap(rect)
        let wanted = gap.h - length
        if ink.count == 0, wanted < 16 {
            sendGapOp(["op": "close", "gap": gap.id], LocalGapOp(op: "close", gap: gap.id))
            return
        }
        let floor = ink.count > 0 ? ink.bottom + 6 : 12
        if wanted < floor { onFlashTimed("The space can't get smaller than the writing in it", 2.5) }
        let h = max(wanted, floor)
        guard h < gap.h - 0.5 else { return }
        resizeGap(gap, to: h)
    }

    /// „+ Space“ im Menü einer Auswahl: Platz unter der markierten Handschrift
    fileprivate func spaceBelowSelection(from menu: SelectionMenuContext) {
        guard k > 0, !viewOnly else { return }
        guard let lasso = lassoPath, inkPrint(near: lasso.bounds) == lasso.inkPrint else {
            onFlashTimed("Please circle the spot with the lasso again", 2.5)
            return
        }
        // Die Striche im Lasso (wie bei einer Frage), sonst das Lasso selbst
        let toCanvas = CGAffineTransform(scaleX: k, y: k)
        let polygon = lasso.points.map { $0.applying(toCanvas) }
        let area = lasso.bounds.applying(toCanvas)
        let picked = canvas.drawing.strokes.filter { $0.renderBounds.intersects(area) && LassoGeometry.mostlyInside($0, polygon) }
        var box = lasso.bounds
        if !picked.isEmpty {
            let ink = picked.reduce(CGRect.null) { $0.union($1.renderBounds) }
            box = CGRect(x: ink.minX / k, y: ink.minY / k, width: ink.width / k, height: ink.height / k)
        }
        lassoPath = nil
        movedLasso = nil
        DispatchQueue.main.async { [weak self] in self?.endLassoSelection() }
        openGap(at: CGPoint(x: box.midX, y: box.maxY), height: 200, button: true)
        onFlashTimed("Making space below – the Mac typesets it in a moment", 2.5)
    }

    fileprivate func gapButtonTapped(_ id: String, _ kind: GapOverlay.Button) {
        guard !viewOnly, let hit = shownGaps().first(where: { $0.gap.id == id }) else { return }
        switch kind {
        case .close:
            sendGapOp(["op": "close", "gap": id], LocalGapOp(op: "close", gap: id))
        case .typeset:
            let r = hit.rect
            let corners = [CGPoint(x: r.minX, y: r.minY), CGPoint(x: r.maxX, y: r.minY),
                           CGPoint(x: r.maxX, y: r.maxY), CGPoint(x: r.minX, y: r.maxY)]
            sendAsk(LassoPath(points: corners, bounds: r, inkPrint: 0), effort: "quick", mode: "typeset", gap: id)
            reloadGapMarks()
        }
    }

    /// Schickt einen Auftrag an den Mac; der Streifen erscheint gleich, das Ergebnis mit dem neuen PDF
    private func sendGapOp(_ body: [String: Any], _ local: LocalGapOp) {
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        let opId = UUID().uuidString
        gapLocal[opId] = local
        reloadGapMarks()
        let engine = sync, id = doc.id
        Task { [weak self] in
            do {
                let state = try await engine.gapOp(id, id: opId, body: body)
                self?.gapLocal[opId]?.acked = true
                self?.applyGapState(state)
            } catch {
                guard let self else { return }
                self.gapLocal[opId] = nil
                self.reloadGapMarks()
                self.onFlashTimed(SyncEngine.gapErrorText(error), 3)
            }
        }
    }
}

// MARK: Text von Fotos (Walters Wunsch 15.12.), Vortragsmodus (Mathias' Wunsch 15.12.)

extension CanvasController {
    /// Die Kamera in der Leiste nur bei LaTeX-Dokumenten (nach jedem neuen PDF gemeldet): in Walters App für Text von
    /// Fotos von Papierzetteln, in Mathias' App für Fotos von Tafel oder Folien in einem Vortrag
    fileprivate func photoTextChanged() {
        let latex = isLaTeXDocument
        DispatchQueue.main.async { [weak self] in self?.onLaTeX(latex) }
    }

    /// Kamera in der Leiste: Fotos aufnehmen (der Scanner des Systems, mit `library` aus der Mediathek, mit `camera`
    /// ein gewöhnliches Foto ohne Blitz), dann auf die Stelle tippen, an die ihr Inhalt soll. Der Claude des Projekts
    /// schreibt ihn dort in die .tex (Frage mit mode "fotos"), der Mac setzt neu; was auf der Seite steht, bleibt.
    ///
    /// Vortragsmodus (`talk`, Mathias' Wunsch 15.12.; in Walters App seit 19.12. abends der zweite Abschnitt des
    /// Kamera-Menüs): Neben der Bitte steht „At the End“ (Abschnitt „Talk notes“ am Ende), mit `atEnd` (Talk Mode) gehen
    /// die Fotos ohne Nachfrage gleich dorthin. Er fotografiert weiter, während Claude arbeitet: Die Aufträge warten am
    /// Server und kommen der Reihe nach dran. Fotos, für die er noch keine Stelle gewählt hat, gehen mit den nächsten
    /// Fotos ans Ende. Ohne `talk` (Papierzettel, nur Walters App): Claude tippt den Text ab, an die Stelle, auf die er
    /// tippt; Fotos ohne Stelle fallen weg
    func startPhotoText(library: Bool = false, camera: Bool = false, atEnd: Bool = false,
                        talk: Bool = !Edition.isWalter) {
        guard sync.isConfigured else {
            onFlashTimed("Set up the server first (gear icon in the library)", 2.5)
            return
        }
        guard doc.kind == .pdf, isLaTeXDocument else {
            onFlashTimed(talk ? "Photos go into LaTeX documents only"
                : "Text from photos goes into LaTeX documents only", 2.5)
            return
        }
        guard !viewOnly else {
            onFlashTimed("Tap Edit first", 2)
            return
        }
        photoPlacementInterrupted()
        let end = atEnd && talk
        PaperScanner.present(from: self, library: library, camera: camera) { [weak self] images in
            self?.photosTaken(images, atEnd: end, talk: talk)
        }
    }

    /// Die Fotos sind da (leer: abgebrochen): verkleinern, dann auf die Stelle warten; mit `atEnd` gleich ans Ende.
    /// talk: aus einem Vortrag (sonst Papierzettel)
    fileprivate func photosTaken(_ images: [UIImage], atEnd: Bool = false, talk: Bool = !Edition.isWalter) {
        guard !images.isEmpty, !left else { return }
        onFlashTimed("Preparing \(PaperPhotos.named(images.count)) …", 8)
        Task { [weak self] in
            let jpegs = await Task.detached(priority: .userInitiated) { PaperPhotos.jpegs(images) }.value
            guard let self, !self.left else { return }
            guard !jpegs.isEmpty else {
                self.onFlashTimed("Could not read the photos", 2.5)
                return
            }
            self.onFlashTimed("", 0)
            // Warten von zuvor noch Fotos ohne Stelle (zweimal schnell hintereinander): Fotos aus einem Vortrag gehen
            // zuerst ans Ende, Fotos von Zetteln werden wie bisher durch die neuen ersetzt (unten)
            if self.photoTalk { self.placePendingPhotosAtEnd() }
            if atEnd {
                self.placePhotoTextAtEnd(jpegs)
                return
            }
            self.photoPlacement = jpegs
            self.photoTalk = talk
            self.applyTool()
            let named = PaperPhotos.named(jpegs.count)
            self.showPhotoPrompt(talk ? "Tap where the content of \(named) should go"
                : "Tap where the text from \(named) should go", atEnd: talk)
            #if DEBUG
            NSLog("Fotos-Debug: %d Fotos bereit (%d KB), warte auf die Stelle", jpegs.count,
                  jpegs.reduce(0) { $0 + $1.count } / 1024)
            #endif
        }
    }

    /// „Cancel“ neben der Bitte (bei Fotos von Zetteln auch ein anderes Werkzeug oder die Leinwand geht zu): Die Fotos
    /// fallen weg
    func cancelPhotoPlacement(apply: Bool = true) {
        guard photoPlacement != nil else { return }
        photoPlacement = nil
        if apply { applyTool() }
        showPhotoPrompt(nil)
    }

    /// „At the End“ neben der Bitte (Vortragsmodus): die Fotos ans Ende, in den Abschnitt „Talk notes“
    func placePendingPhotosAtEnd(apply: Bool = true) {
        guard let photos = photoPlacement else { return }
        placePhotoTextAtEnd(photos, apply: apply)
    }

    /// Er wählt keine Stelle (neue Fotos, ein anderes Werkzeug, die Leinwand geht zu, die App geht in den Hintergrund):
    /// Fotos aus einem Vortrag gehen ans Ende (wer nicht tippt, bekommt sie dort), Fotos von Zetteln fallen weg wie bisher
    fileprivate func photoPlacementInterrupted(apply: Bool = true) {
        if photoTalk {
            placePendingPhotosAtEnd(apply: apply)
        } else {
            cancelPhotoPlacement(apply: apply)
        }
    }

    /// Ans Ende (Vortragsmodus): die Stelle am unteren Rand der letzten Seite. Der Claude des Projekts braucht keine
    /// Stelle, er schreibt in den Abschnitt „Talk notes“ am Ende; ein Server ohne den Vortragsmodus behandelt es wie
    /// Text an dieser Stelle, also auch am Ende
    fileprivate func placePhotoTextAtEnd(_ photos: [Data], apply: Bool = true) {
        guard let frame = layout.frames.last, k > 0 else {
            onFlashTimed("Could not place the photos, please try again", 2.5)
            return
        }
        placePhotoText(photos, at: CGPoint(x: frame.minX + 60, y: frame.maxY - 40), vortrag: "ende", apply: apply)
    }

    /// Nie mitten in einer Änderung der Ansicht (apply kommt aus SwiftUI); auch, wenn die Leinwand inzwischen zu ist.
    /// atEnd: neben der Bitte auch „At the End“ (Fotos aus einem Vortrag)
    private func showPhotoPrompt(_ text: String?, atEnd: Bool = false) {
        let prompt = onPhotoPrompt
        DispatchQueue.main.async { prompt(text, atEnd) }
    }

    @objc fileprivate func handlePhotoTap(_ g: UITapGestureRecognizer) {
        guard g.state == .ended, let photos = photoPlacement else { return }
        let s = k * canvas.zoomScale
        guard s > 0, !layout.frames.isEmpty else { return }
        let p = g.location(in: canvas)
        placePhotoText(photos, at: CGPoint(x: p.x / s, y: p.y / s), vortrag: photoTalk ? "stelle" : nil)
    }

    /// Die Stelle für den Text: `point` in Seitenpunkten (alle Seiten untereinander). Die Frage geht wie Ask an den
    /// Claude des Projekts, mit den Fotos daneben (foto-1.jpg …), dem Bild der Stelle (pink umrandet) und der Seite.
    /// `vortrag`: Fotos aus einem Vortrag, "stelle" oder "ende"; nil: Fotos von Zetteln (Walters App)
    fileprivate func placePhotoText(_ photos: [Data], at point: CGPoint, vortrag: String? = nil, apply: Bool = true) {
        guard k > 0, !layout.frames.isEmpty else { return }
        let page = layout.page(at: point.y)
        let frame = layout.frames[page]
        guard frame.insetBy(dx: -12, dy: -12).contains(point) else {
            onFlashTimed("Tap on a page", 1.5)
            return
        }
        // Die Stelle: ein Kästchen um den Punkt, etwa eine Zeile hoch, auf der Seite
        let local = CGPoint(x: point.x - frame.minX, y: point.y - frame.minY)
        let spot = CGRect(x: local.x - 20, y: local.y - 12, width: 40, height: 24)
            .intersection(CGRect(origin: .zero, size: frame.size))
        guard !spot.isNull, !spot.isEmpty else {
            onFlashTimed("Tap on a page", 1.5)
            return
        }
        photoPlacement = nil
        if apply { applyTool() }
        showPhotoPrompt(nil)
        askOverlay.flash(spot.offsetBy(dx: frame.minX, dy: frame.minY).insetBy(dx: -4, dy: -4))

        let toCanvas = CGAffineTransform(scaleX: k, y: k)
        let strokes = canvas.drawing.strokes
        let context = InfinityGesture.context(around: spot, pageSize: frame.size)
        // Auf dem Bild der ganzen Seite ist die Stelle umrandet wie sonst die Frage
        let outline = [CGPoint(x: spot.minX - 2, y: spot.minY - 2), CGPoint(x: spot.maxX + 2, y: spot.minY - 2),
                       CGPoint(x: spot.maxX + 2, y: spot.maxY + 2), CGPoint(x: spot.minX - 2, y: spot.maxY + 2)]
        let span = PageExport.contextSpan(around: page, count: layout.frames.count, effort: "quick")
        let spanArea = layout.frames[span.lowerBound].union(layout.frames[span.upperBound]).applying(toCanvas)
        let snap = PageExport(frames: layout.frames, pdf: pdf,
                              ink: PKDrawing(strokes: strokes.filter { $0.renderBounds.intersects(spanArea) })
                                  .transformed(using: toPage))
        let pageNotes = settledNotes(pages: page...page), spanNotes = settledNotes(pages: span)
        #if DEBUG
        let stale = debugStalePhotoPV ? 1 : 0
        debugStalePhotoPV = false
        #else
        let stale = 0
        #endif
        let ask = Ask(id: UUID().uuidString, status: "local",
                      anchor: AskAnchor(page: page, x: Double(spot.minX), y: Double(spot.minY),
                                        w: Double(spot.width), h: Double(spot.height)),
                      pv: currentPagesVersion - stale, effort: "quick", created: Date().timeIntervalSince1970,
                      from: isPad ? "iPad" : "iPhone", mode: "fotos", vortrag: vortrag)
        let caption = vortrag == "ende" ? PaperPhotos.talkEndCaption
            : vortrag != nil ? PaperPhotos.talkCaption : PaperPhotos.caption
        let named = PaperPhotos.named(photos.count)
        let placed = vortrag == "ende" ? "Claude is adding \(named) to the Talk notes at the end"
            : vortrag != nil ? "Claude is adding the content of \(named) here"
            : "Claude is typing the text from \(named) here"
        let folder = sync.asks.imageFolder(doc.id, ask.id)
        let asks = sync.asks, id = doc.id
        // Hinweise auch, wenn diese Leinwand inzwischen zu ist (Tab gewechselt)
        let flash = onFlashTimed
        Task {
            let background = BackgroundWork("Fotos an Claude vorbereiten")
            defer { background.end() }
            var e = snap
            e.notes = await pageNotes()
            let export = e
            do {
                try await PageExport.run {
                    let question = export.meaningJPEG(page: page, spot: spot, context: context, caption: caption)
                    let pageImage = export.askPageJPEG(page: page, lasso: outline)
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    for (i, photo) in photos.enumerated() {
                        try photo.write(to: folder.appendingPathComponent("foto-\(i + 1).jpg"), options: .atomic)
                    }
                    try question.write(to: folder.appendingPathComponent("question.jpg"), options: .atomic)
                    try pageImage.write(to: folder.appendingPathComponent("page.jpg"), options: .atomic)
                }
                // Die Markierung gleich; hinauf geht die Frage, sobald die Seiten um sie fertig sind
                asks.add(id, ask, preparing: true)
                flash(placed, 2.5)
            } catch {
                flash("Could not prepare the photos: \(error.localizedDescription)", 3)
                return
            }
            e.notes = await spanNotes()
            await PageExport.writeContext(e, span: span, question: page, pv: ask.pv, effort: "quick", to: folder)
            asks.prepared(id, ask.id)
        }
    }
}
