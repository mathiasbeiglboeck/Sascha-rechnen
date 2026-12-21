import UIKit

/// Ask per Sprache (Wunsch 19.12.): das Feld neben der umkreisten Stelle, solange er spricht (CanvasController.beginVoice).
/// Oben das Mikrofon (an oder angehalten; es schlägt aus, wenn er spricht), was gerade geschieht, die Sprache (DE, EN:
/// Umschalten erkennt das schon Gesagte neu), Neuanfang und Schließen; darunter der erkannte Text (der noch unsichere
/// Rest grau) und Claudes Einträge wie in der Liste einer Auswahl (Edit, Suggestion, Annotate, Ask, je mit −, +). Ein
/// Eintrag sendet das Gesagte mit der Stelle. Liegt wie die Liste über der Fläche (InkCanvasView.placeBeside), aber
/// Berührungen daneben schließen es nicht: Er schreibt oder umkreist vielleicht gerade etwas dazu
final class VoicePanel: UIView {
    /// ✕: abbrechen
    var onClose: (() -> Void)?

    private let input: VoiceInput
    private let grid: SelectionMenuPanel
    private let background = UIVisualEffectView(effect: UIBlurEffect(style: .systemThickMaterial))
    private let mic = VoiceButton(type: .custom)
    private let levelRing = CAShapeLayer()
    private let status = UILabel()
    private let languages = UISegmentedControl(items: [SpeechLanguage.german.label, SpeechLanguage.english.label])
    private let again = VoiceButton(type: .custom)
    private let close = VoiceButton(type: .custom)
    private let transcript = UITextView()
    private let placeholder: String
    private let palmGuard: Bool
    /// Er hat gewählt, das Gesagte geht hinaus: nichts mehr wählbar
    private var busy = false
    private var shownText: NSAttributedString?
    private var shownImage: String?
    /// Schwebt der Pencil über dem Feld (oder tat er es eben noch)? Dann ist ein Finger darauf fast immer der Handballen
    private var hovered = false
    private var hoverEnded = Date.distantPast

    private static let cornerRadius: CGFloat = 14
    private static let headerHeight: CGFloat = 52

    /// `sections`: Claudes Einträge (gewählt wird über ihre Handler); `maxWidth`: so breit darf es höchstens sein;
    /// `palmGuard`: am iPad, wo nur der Pencil zeichnet (siehe SelectionMenuPanel.palmGuard)
    init(input: VoiceInput, sections: [[UIAction]], placeholder: String, maxWidth: CGFloat, scale: CGFloat,
         palmGuard: Bool) {
        self.input = input
        self.placeholder = placeholder
        self.palmGuard = palmGuard
        let wanted = min(maxWidth, 440)
        grid = SelectionMenuPanel(sections: sections, maxWidth: max(maxWidth, 44), scale: scale, plain: true,
                                  minWidth: wanted)
        super.init(frame: .zero)
        let width = grid.bounds.width
        let pixel = 1 / max(scale, 1)
        let textHeight = ceil(UIFont.preferredFont(forTextStyle: .body).lineHeight * 4 + 16)
        frame = CGRect(x: 0, y: 0, width: width,
                       height: Self.headerHeight + textHeight + pixel + grid.bounds.height)

        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.2
        layer.shadowRadius = 16
        layer.shadowOffset = CGSize(width: 0, height: 4)
        background.frame = bounds
        background.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        background.layer.cornerRadius = Self.cornerRadius
        background.layer.cornerCurve = .continuous
        background.clipsToBounds = true
        addSubview(background)
        let content = background.contentView

        // Kopfzeile: Mikrofon, was geschieht, Sprache, neu anfangen, schließen
        mic.frame = CGRect(x: 4, y: 4, width: 44, height: 44)
        levelRing.path = UIBezierPath(ovalIn: CGRect(x: -17, y: -17, width: 34, height: 34)).cgPath
        levelRing.position = CGPoint(x: 22, y: 22)
        levelRing.fillColor = UIColor.systemRed.withAlphaComponent(0.16).cgColor
        mic.layer.insertSublayer(levelRing, at: 0)
        mic.addAction(UIAction { [weak self] _ in self?.micTapped() }, for: .touchUpInside)
        close.frame = CGRect(x: width - 48, y: 4, width: 44, height: 44)
        close.setSymbol("xmark", color: .secondaryLabel)
        close.accessibilityLabel = "Cancel"
        close.addAction(UIAction { [weak self] _ in self?.onClose?() }, for: .touchUpInside)
        again.frame = CGRect(x: width - 92, y: 4, width: 44, height: 44)
        again.setSymbol("arrow.counterclockwise", color: .secondaryLabel)
        again.accessibilityLabel = "Start Over"
        again.addAction(UIAction { [weak self] _ in self?.input.startOver() }, for: .touchUpInside)
        languages.frame = CGRect(x: width - 92 - 8 - 92, y: 10, width: 92, height: 32)
        languages.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            self.input.setLanguage(self.languages.selectedSegmentIndex == 1 ? .english : .german)
        }, for: .valueChanged)
        languages.accessibilityLabel = "Language"
        status.frame = CGRect(x: 52, y: 4, width: max(languages.frame.minX - 8 - 52, 40), height: 44)
        status.font = UIFont.preferredFont(forTextStyle: .footnote)
        status.adjustsFontForContentSizeCategory = true
        status.textColor = .secondaryLabel
        status.numberOfLines = 2
        status.adjustsFontSizeToFitWidth = true
        status.minimumScaleFactor = 0.75
        for view in [mic, status, languages, again, close] as [UIView] { content.addSubview(view) }

        // Der erkannte Text, die letzten vier Zeilen sichtbar
        transcript.frame = CGRect(x: 0, y: Self.headerHeight, width: width, height: textHeight)
        transcript.backgroundColor = .clear
        transcript.isEditable = false
        transcript.isSelectable = false
        transcript.textContainerInset = UIEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        transcript.showsVerticalScrollIndicator = true
        transcript.accessibilityLabel = "What you said"
        content.addSubview(transcript)

        let line = UIView(frame: CGRect(x: 0, y: transcript.frame.maxY, width: width, height: pixel))
        line.backgroundColor = UIColor.label.withAlphaComponent(0.18)
        content.addSubview(line)

        grid.frame.origin = CGPoint(x: 0, y: line.frame.maxY)
        grid.palmGuard = palmGuard
        grid.onChoose = { [weak self] action in
            guard let self, !self.busy else { return }
            action.performWithSender(nil, target: nil)
        }
        content.addSubview(grid)

        for button in [mic, again, close] {
            button.ignoresTouch = { [weak self] touch in self?.isPalm(touch) ?? false }
        }
        addGestureRecognizer(UIHoverGestureRecognizer(target: self, action: #selector(hoveredOver(_:))))
        input.onChange = { [weak self] in self?.refresh() }
        refresh()
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) wird nicht verwendet") }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: Self.cornerRadius).cgPath
    }

    /// Er hat gewählt (das Letzte wird erkannt, dann geht es hinaus) oder es geht doch weiter (false)
    func setBusy(_ busy: Bool) {
        self.busy = busy
        refresh()
    }

    /// Weg damit (gesendet oder abgebrochen)
    func dismiss() {
        input.onChange = nil
        isUserInteractionEnabled = false
        UIView.animate(withDuration: 0.12, animations: { self.alpha = 0 }, completion: { _ in self.removeFromSuperview() })
    }

    #if DEBUG
    /// debug/voice?choose=…: einen Eintrag wählen wie mit dem Pencil (Kürzel oder Titel)
    func debugChoose(_ title: String) -> Bool {
        grid.debugChoose(title)
    }

    /// Fürs Protokoll: wo es liegt, was es zeigt
    var debugSummary: String {
        "Feld bei \(frame), Status „\(status.text ?? "")“, Text „\(input.text)“, Sprache \(input.language.rawValue), "
            + "Phase \(input.phase), Einträge \(grid.debugTitles)"
    }
    #endif

    private func micTapped() {
        guard !busy else { return }
        if input.phase == .listening || input.phase == .starting { input.pause() } else { input.resume() }
    }

    private func refresh() {
        let phase = input.phase
        let listening = phase == .listening
        let image = listening ? "mic.fill" : phase == .paused ? "mic.slash.fill" : "mic"
        if image != shownImage {
            shownImage = image
            mic.setSymbol(image, color: listening ? .systemRed : .secondaryLabel)
        }
        mic.accessibilityLabel = listening ? "Pause the Microphone" : "Turn the Microphone On"
        CATransaction.begin()
        CATransaction.setAnimationDuration(0.08)
        let grow = listening ? 1 + CGFloat(input.level) * 0.45 : 1
        levelRing.transform = CATransform3DMakeScale(grow, grow, 1)
        levelRing.opacity = listening ? 1 : 0
        CATransaction.commit()

        status.text = statusText(phase)
        languages.selectedSegmentIndex = input.language == .german ? 0 : 1
        let open = !busy && phase != .finishing && phase != .ended
        languages.isEnabled = open
        again.isEnabled = open
        mic.isEnabled = open
        grid.isUserInteractionEnabled = open && phase != .failed
        grid.alpha = grid.isUserInteractionEnabled ? 1 : 0.45
        showText()
    }

    private func statusText(_ phase: VoiceInput.Phase) -> String {
        if busy || phase == .finishing { return "Sending …" }
        // Was der Erkenner ansagt (lädt das Modell, der ältere hört zu) nur bei offenem Mikrofon
        switch phase {
        case .starting: return input.note ?? input.engineNote ?? "Getting ready …"
        case .listening:
            return input.note ?? input.engineNote ?? (input.text.isEmpty ? "Listening – just talk" : "Listening …")
        case .paused: return input.note ?? "Paused – tap the microphone to go on"
        case .failed: return input.note ?? "Speech recognition doesn't work here"
        case .finishing, .ended: return ""
        }
    }

    /// Der erkannte Text, der feste Teil schwarz, der unsichere grau; immer das Ende sichtbar
    private func showText() {
        let body = UIFont.preferredFont(forTextStyle: .body)
        let (fixed, pending) = input.parts
        let text = NSMutableAttributedString()
        if fixed.isEmpty && pending.isEmpty {
            text.append(NSAttributedString(string: placeholder,
                                           attributes: [.font: body, .foregroundColor: UIColor.tertiaryLabel]))
        } else {
            text.append(NSAttributedString(string: fixed, attributes: [.font: body, .foregroundColor: UIColor.label]))
            text.append(NSAttributedString(string: pending,
                                           attributes: [.font: body, .foregroundColor: UIColor.secondaryLabel]))
        }
        guard text != shownText else { return }
        shownText = text
        transcript.attributedText = text
        transcript.layoutIfNeeded()
        let bottom = max(0, transcript.contentSize.height - transcript.bounds.height)
        transcript.setContentOffset(CGPoint(x: 0, y: bottom), animated: false)
    }

    private func isPalm(_ touch: UITouch) -> Bool {
        palmGuard && touch.type == .direct && (hovered || Date().timeIntervalSince(hoverEnded) < 0.5)
    }

    @objc private func hoveredOver(_ g: UIHoverGestureRecognizer) {
        switch g.state {
        case .began, .changed:
            // Nur der Pencil meldet beim Schweben eine Höhe (ein Zeiger 0)
            if hovered || g.zOffset > 0 { hovered = true }
        default:
            if hovered {
                hovered = false
                hoverEnded = Date()
            }
        }
    }
}

/// Ein Knopf im Feld zum Sprechen, der Berührungen nicht annimmt, die `ignoresTouch` nennt (den Handballen am iPad), wie
/// die Einträge der Liste (SelectionMenuButton)
final class VoiceButton: UIButton {
    var ignoresTouch: ((UITouch) -> Bool)?
    private var ignored = Set<ObjectIdentifier>()

    /// Ein Symbol in der Größe der Kürzel der Liste
    func setSymbol(_ name: String, color: UIColor) {
        let config = UIImage.SymbolConfiguration(font: UIFontMetrics(forTextStyle: .body)
            .scaledFont(for: UIFont.systemFont(ofSize: 19, weight: .medium)))
        setImage(UIImage(systemName: name, withConfiguration: config)?.withRenderingMode(.alwaysTemplate), for: .normal)
        tintColor = color
    }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.5 : 1 }
    }

    override var isEnabled: Bool {
        didSet { alpha = isEnabled ? 1 : 0.35 }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        var rest = Set<UITouch>()
        for touch in touches {
            if ignoresTouch?(touch) == true { ignored.insert(ObjectIdentifier(touch)) } else { rest.insert(touch) }
        }
        if !rest.isEmpty { super.touchesBegan(rest, with: event) }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        let rest = touches.filter { !ignored.contains(ObjectIdentifier($0)) }
        if !rest.isEmpty { super.touchesMoved(rest, with: event) }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        let rest = unignored(touches)
        if !rest.isEmpty { super.touchesEnded(rest, with: event) }
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        let rest = unignored(touches)
        if !rest.isEmpty { super.touchesCancelled(rest, with: event) }
    }

    private func unignored(_ touches: Set<UITouch>) -> Set<UITouch> {
        var rest = Set<UITouch>()
        for touch in touches where ignored.remove(ObjectIdentifier(touch)) == nil { rest.insert(touch) }
        return rest
    }
}
