import UIKit

/// Markierungen von „Claude fragen“: eine kleine Sprechblase rechts oben neben jeder Frage. Grau mit Uhr, solange
/// sie wartet; grau mit Pünktchen, während Claude am Mac nachdenkt; blau, sobald die Antwort da ist (gefüllt, bis sie
/// gelesen ist); orange, wenn es nicht geklappt hat.
///
/// Liegt im Scrollbereich der Leinwand über der Tinte, wird aber nicht mitskaliert: Die Blasen bleiben bei jedem
/// Zoom gleich groß, nur ihre Stelle folgt den Seiten (`layout(scale:)`). Nur Anzeige: Antippen und Ziehen erkennt
/// die Leinwand (MarkTapGesture). Gehört nie zur Zeichnung, also auch nicht in Export, Briefkasten oder Teilen.
///
/// Eine Blase lässt sich verschieben (Wunsch 13.12.): lang drücken, dann ziehen. Ihre Mitte steht danach an einer
/// festen Stelle relativ zur Frage (`Ask.markAt`, Seitenpunkte), sie wandert also mit, wenn die Seiten rücken.
final class AskOverlay: UIView {
    static let size: CGFloat = 26

    private var marks: [String: AskMarkView] = [:]
    /// Ecke rechts oben der Frage, in Seitenpunkten (alle Seiten untereinander)
    private var anchors: [String: CGPoint] = [:]
    /// Rechteck der Frage in Seitenpunkten (für die Hervorhebung, solange ihre Karte offen ist)
    private var rects: [String: CGRect] = [:]
    /// Hierher gezogene Blasen: ihre Mitte in Seitenpunkten von der Ecke rechts oben der Frage aus (Ask.markAt)
    private var offsets: [String: CGPoint] = [:]
    /// Die Blase, die gerade gezogen wird: Sie bleibt, wo der Finger oder Pencil sie hat, bis sie losgelassen wird
    private(set) var dragging: String?
    /// Von oben nach unten
    private var order: [String] = []
    private var scale: CGFloat = 0
    private var highlighted: String?
    private let highlight = CAShapeLayer()
    /// Ask per Sprache (Wunsch 19.12.): das Lasso, um das er gerade spricht oder dessen Liste offen ist, in Seitenpunkten
    private var spokenSpot: [CGPoint]?
    private let spokenOutline = CAShapeLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        backgroundColor = .clear
        clipsToBounds = false
        highlight.fillColor = Palette.blue.withAlphaComponent(0.06).cgColor
        highlight.strokeColor = Palette.blue.withAlphaComponent(0.7).cgColor
        highlight.lineWidth = 1.5
        highlight.lineDashPattern = [5, 4]
        highlight.isHidden = true
        layer.addSublayer(highlight)
        // Pink wie die Stelle in den Bildern für Claude; gestrichelt, die Striche wandern, solange es zu sehen ist
        spokenOutline.fillColor = UIColor(red: 1, green: 0.12, blue: 0.56, alpha: 0.05).cgColor
        spokenOutline.strokeColor = UIColor(red: 1, green: 0.12, blue: 0.56, alpha: 0.85).cgColor
        spokenOutline.lineWidth = 2
        spokenOutline.lineJoin = .round
        spokenOutline.lineDashPattern = [7, 5]
        spokenOutline.isHidden = true
        layer.addSublayer(spokenOutline)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) wird nicht verwendet") }

    /// Zeigt die Fragen, die zu diesen Seiten passen: Seite vorhanden, und ihre Stelle gehört nicht zu einem
    /// neueren Seitenstand als dem hier (sonst stünde sie kurz auf der falschen Seite, bis die neuen Seiten da sind)
    func set(_ asks: [Ask], frames: [CGRect], pagesVersion: Int) {
        var keep = Set<String>()
        for ask in asks where ask.isVisible && frames.indices.contains(ask.anchor.page) && ask.pv <= pagesVersion {
            let page = frames[ask.anchor.page]
            let rect = ask.anchor.rect.offsetBy(dx: page.minX, dy: page.minY)
            keep.insert(ask.id)
            anchors[ask.id] = CGPoint(x: rect.maxX, y: rect.minY)
            rects[ask.id] = rect
            if let at = ask.markAt, at.count == 2, at.allSatisfy({ $0.isFinite }) {
                offsets[ask.id] = CGPoint(x: at[0], y: at[1])
            } else {
                offsets[ask.id] = nil
            }
            let mark = marks[ask.id] ?? {
                let m = AskMarkView()
                addSubview(m)
                marks[ask.id] = m
                return m
            }()
            mark.show(ask)
        }
        for (id, mark) in marks where !keep.contains(id) {
            mark.removeFromSuperview()
            marks[id] = nil
            anchors[id] = nil
            rects[id] = nil
            offsets[id] = nil
            if dragging == id { dragging = nil }
        }
        order = keep.sorted { (anchors[$0]?.y ?? 0, $0) < (anchors[$1]?.y ?? 0, $1) }
        if let highlighted, !keep.contains(highlighted) { self.highlighted = nil }
        if scale > 0 { layout(scale: scale) }
    }

    /// Stellen in Inhaltspunkten der Leinwand; `s` = Bildschirmpunkte je Seitenpunkt (k · Zoom). An denselben Stellen
    /// aufrufen wie das Skalieren der Seiten
    func layout(scale s: CGFloat) {
        guard s > 0 else { return }
        scale = s
        let w = Self.size
        let maxX = PageLayout.width * s - w - 2
        var placed: [CGRect] = []
        for id in order {
            guard let a = anchors[id], let mark = marks[id] else { continue }
            // Die gezogene Blase bleibt beim Finger oder Pencil, die anderen weichen ihr nicht aus
            if id == dragging { continue }
            var f = CGRect(x: a.x * s + 4, y: a.y * s - 4, width: w, height: w)
            if let o = offsets[id] {
                // Hierher gezogen: ihre Mitte an dieser Stelle, aber nie über den Rand der Seite hinaus
                f.origin = CGPoint(x: min(max((a.x + o.x) * s - w / 2, 0), maxX + 2), y: max((a.y + o.y) * s - w / 2, 0))
            } else if f.minX > maxX {
                // Kein Platz rechts der Frage: über ihr rechtem Ende
                f.origin = CGPoint(x: maxX, y: a.y * s - w - 4)
            }
            // Nicht übereinander: die nächste darunter
            while let hit = placed.first(where: { $0.intersects(f) }) { f.origin.y = hit.maxY + 4 }
            mark.frame = f
            placed.append(f)
        }
        updateHighlight()
        updateSpokenSpot()
    }

    /// Ask per Sprache (Wunsch 19.12.): die umkreiste Stelle zeigen, solange ihre Liste oder das Feld zum Sprechen offen
    /// ist (nach einem Lasso ohne Striche zeigt PencilKit nichts mehr davon). `points`: das Lasso in Seitenpunkten; nil:
    /// nicht mehr zeigen
    func showSpokenSpot(_ points: [CGPoint]?) {
        spokenSpot = points
        updateSpokenSpot()
    }

    private func updateSpokenSpot() {
        guard let points = spokenSpot, points.count > 2, scale > 0 else {
            spokenOutline.removeAnimation(forKey: "wandern")
            spokenOutline.isHidden = true
            return
        }
        let path = CGMutablePath()
        path.addLines(between: points.map { CGPoint(x: $0.x * scale, y: $0.y * scale) })
        path.closeSubpath()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        spokenOutline.path = path
        spokenOutline.isHidden = false
        CATransaction.commit()
        if spokenOutline.animation(forKey: "wandern") == nil {
            let march = CABasicAnimation(keyPath: "lineDashPhase")
            march.fromValue = 0
            march.toValue = -24
            march.duration = 0.9
            march.repeatCount = .infinity
            spokenOutline.add(march, forKey: "wandern")
        }
        if layer.sublayers?.last !== spokenOutline { layer.addSublayer(spokenOutline) }
    }

    // MARK: Ziehen (Wunsch 13.12.)

    /// Die Blase hebt sich ab: etwas größer, mit mehr Schatten, über den anderen
    func lift(_ id: String) {
        guard let mark = marks[id] else { return }
        dragging = id
        bringSubviewToFront(mark)
        UIView.animate(withDuration: 0.15) {
            mark.transform = CGAffineTransform(scaleX: 1.3, y: 1.3)
            mark.layer.shadowOpacity = 0.35
            mark.layer.shadowRadius = 5
        }
    }

    /// Die gezogene Blase folgt: `center` in Inhaltspunkten der Leinwand
    func move(_ id: String, center: CGPoint) {
        guard id == dragging, let mark = marks[id] else { return }
        mark.center = center
    }

    /// Wo die Mitte der gezogenen Blase hinkommt, wenn sie bei `center` (Inhaltspunkte der Leinwand) losgelassen wird:
    /// in Seitenpunkten von der Ecke rechts oben ihrer Frage aus (nil: keine solche Blase)
    func offset(_ id: String, droppedAt center: CGPoint) -> CGPoint? {
        guard let a = anchors[id], scale > 0 else { return nil }
        return CGPoint(x: center.x / scale - a.x, y: center.y / scale - a.y)
    }

    /// Losgelassen: wieder normal groß, an der neuen Stelle `offset` (wie `offset(_:droppedAt:)`; nil: zurück an den
    /// gewohnten Platz), oder abgebrochen (`keep`: die Stelle bleibt, wie sie vor dem Ziehen war). Die Frage selbst
    /// (`Ask.markAt`) ändert der Aufrufer; `set` übernimmt danach dieselbe Stelle
    func drop(_ id: String, offset: CGPoint?, keep: Bool = false) {
        guard dragging == id else { return }
        dragging = nil
        if !keep { offsets[id] = offset }
        if let mark = marks[id] {
            UIView.animate(withDuration: 0.15) {
                mark.transform = .identity
                mark.layer.shadowOpacity = 0.2
                mark.layer.shadowRadius = 2
            }
        }
        if scale > 0 { layout(scale: scale) }
    }

    /// Markierung unter `p` (Inhaltspunkte der Leinwand), mit `padding` Punkten Spielraum für den Finger
    func mark(at p: CGPoint, padding: CGFloat) -> String? {
        order.last { marks[$0]?.frame.insetBy(dx: -padding, dy: -padding).contains(p) == true }
    }

    func view(for id: String) -> UIView? { marks[id] }

    /// Umrandet die Frage, solange ihre Karte offen ist (nil: keine)
    func highlight(_ id: String?) {
        highlighted = id
        updateHighlight()
    }

    /// Leuchtet 0,8 s an `rect` auf (Seitenpunkte, alle Seiten untereinander): Ein ∞ mit dem Lasso ist erkannt
    func flash(_ rect: CGRect) {
        guard scale > 0 else { return }
        let box = CGRect(x: rect.minX * scale, y: rect.minY * scale,
                         width: rect.width * scale, height: rect.height * scale).insetBy(dx: -8, dy: -8)
        let glow = CAShapeLayer()
        glow.path = UIBezierPath(roundedRect: box, cornerRadius: 10).cgPath
        glow.fillColor = Palette.blue.withAlphaComponent(0.22).cgColor
        glow.strokeColor = Palette.blue.cgColor
        glow.lineWidth = 2
        glow.opacity = 0
        layer.addSublayer(glow)
        CATransaction.begin()
        CATransaction.setCompletionBlock { glow.removeFromSuperlayer() }
        let fade = CAKeyframeAnimation(keyPath: "opacity")
        fade.values = [0, 1, 1, 0]
        fade.keyTimes = [0, 0.15, 0.55, 1]
        fade.duration = 0.8
        glow.add(fade, forKey: "flash")
        CATransaction.commit()
    }

    private func updateHighlight() {
        guard let id = highlighted, let r = rects[id], scale > 0 else {
            highlight.isHidden = true
            return
        }
        let box = CGRect(x: r.minX * scale, y: r.minY * scale, width: r.width * scale, height: r.height * scale)
            .insetBy(dx: -6, dy: -6)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        highlight.path = UIBezierPath(roundedRect: box, cornerRadius: 6).cgPath
        highlight.isHidden = false
        CATransaction.commit()
    }
}

/// Eine Sprechblase auf weißem Grund (auch auf dunklen PDF-Seiten zu sehen)
final class AskMarkView: UIView {
    private let symbol = UIImageView()
    private let badge = UIImageView()

    init() {
        super.init(frame: CGRect(x: 0, y: 0, width: AskOverlay.size, height: AskOverlay.size))
        isUserInteractionEnabled = false
        backgroundColor = .white
        layer.cornerRadius = AskOverlay.size / 2
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.2
        layer.shadowRadius = 2
        layer.shadowOffset = CGSize(width: 0, height: 1)
        symbol.contentMode = .center
        symbol.frame = bounds
        symbol.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        addSubview(symbol)
        badge.contentMode = .center
        badge.frame = CGRect(x: AskOverlay.size - 10, y: -4, width: 14, height: 14)
        badge.backgroundColor = .white
        badge.layer.cornerRadius = 7
        addSubview(badge)
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) wird nicht verwendet") }

    func show(_ ask: Ask) {
        let name: String, color: UIColor, clock: Bool, label: String
        switch ask.status {
        // „Undo Edit“ (Wunsch 18.12.): zurückgenommen, bzw. der Mac nimmt gerade zurück
        case "answered" where ask.undone != nil:
            name = ask.seen == true ? "arrow.uturn.backward.circle" : "arrow.uturn.backward.circle.fill"
            color = Palette.gray
            clock = false
            label = "Edit undone"
        case "claimed" where ask.isUndoing, "open" where ask.isUndoing:
            name = "arrow.uturn.backward.circle"
            color = Palette.gray
            clock = ask.status == "open"
            label = "Undoing the edit"
        case "answered":
            name = ask.seen == true ? "text.bubble" : "text.bubble.fill"
            color = Palette.blue
            clock = false
            label = "Answer from Claude"
        case "failed":
            name = "exclamationmark.bubble.fill"
            color = Palette.orange
            clock = false
            label = "Question to Claude, failed"
        case "claimed":
            name = "ellipsis.bubble.fill"
            color = Palette.gray
            clock = false
            label = "Claude is thinking"
        default:
            name = "bubble.left.fill"
            color = Palette.gray.withAlphaComponent(0.7)
            clock = true
            label = "Question to Claude, waiting"
        }
        symbol.image = UIImage(systemName: name, withConfiguration: UIImage.SymbolConfiguration(pointSize: 14, weight: .semibold))
        symbol.tintColor = color
        badge.image = clock
            ? UIImage(systemName: "clock.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 9, weight: .bold))
            : nil
        badge.tintColor = Palette.gray
        badge.isHidden = !clock
        accessibilityLabel = label
    }
}
