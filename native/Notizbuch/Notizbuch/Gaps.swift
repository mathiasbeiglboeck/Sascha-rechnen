import UIKit

// Lücken in LaTeX-Dokumenten (Mathias' Wunsch 6.12.): In der gestapelten A4-Ansicht zieht man mit dem Lasso eine gerade
// Linie nach unten zwischen zwei Zeilen; dort öffnet sich Platz, so hoch wie die Linie lang ist („+ Space“ im Menü des
// Lassos tut dasselbe mit fester Höhe). Eine Linie nach oben in der Lücke macht sie kleiner (nie unter die Tinte darin),
// „×“ schließt eine leere Lücke, „Typeset“ setzt die Handschrift darin an genau dieser Stelle in die .tex.
//
// Die Lücken baut der Helfer am Mac ins PDF ein; die App schickt nur Aufträge (SyncEngine.gapOp) und zeigt, bis das neue
// PDF da ist, einen vorläufigen Streifen. Die Lagen der Lücken gelten nur für genau das PDF, für das der Helfer sie
// meldet (dv = pdfVersion). Siehe server/src/luecken.js.

/// Eine Lücke, wie der Helfer sie meldet: Seite (ab 0), Oberkante und Höhe in Seitenpunkten (Seite 768 breit)
struct GapInfo: Decodable, Equatable {
    var id: String
    var page: Int
    var y: CGFloat
    var h: CGFloat
}

/// Ein Auftrag an den Mac: "open" (page, y, h), "resize" (gap, h) oder "close" (gap). status: open, fehler
struct GapOp: Decodable, Equatable {
    var id: String
    var op: String
    var page: Int?
    var y: CGFloat?
    var h: CGFloat?
    var gap: String?
    var status: String
    var note: String?
}

/// Stand eines Dokuments am Server: Lücken für den Seiten- und PDF-Stand pv/dv, laufende und eben gescheiterte Aufträge
struct GapState: Decodable, Equatable {
    var v: Int
    var pv: Int
    var dv: Int
    var gaps: [GapInfo]
    var ops: [GapOp]
}

/// Eine gerade Linie des Lassos, fast senkrecht, ohne Umkehr: Anfang und Ende in Seitenpunkten
enum GapLine {
    /// `scale`: Bildschirmpunkte je Seitenpunkt. Mindestens 40 Bildschirmpunkte lang, höchstens 12° schräg, kein Punkt
    /// weiter als 8 Bildschirmpunkte (bei langen Linien 6 %) neben der Geraden vom Anfang zum Ende
    static func detect(_ raw: [CGPoint], scale s: CGFloat) -> (start: CGPoint, end: CGPoint)? {
        guard s > 0, raw.count >= 2, let a = raw.first, let b = raw.last else { return nil }
        let dx = b.x - a.x, dy = b.y - a.y
        let length = hypot(dx, dy)
        guard abs(dy) * s >= 40, abs(dx) <= abs(dy) * 0.21, length > 0 else { return nil }
        let tolerance = max(8, 0.06 * length * s) / s
        var extreme = a.y
        for p in raw {
            // Abstand zur Geraden durch a und b
            if abs(dy * (p.x - a.x) - dx * (p.y - a.y)) / length > tolerance { return nil }
            // Keine Umkehr: nie mehr als die Toleranz zurück
            if dy > 0 {
                if p.y < extreme - tolerance { return nil }
                extreme = max(extreme, p.y)
            } else {
                if p.y > extreme + tolerance { return nil }
                extreme = min(extreme, p.y)
            }
        }
        return (a, b)
    }
}

/// Was an einer Lücke zu sehen ist
struct GapMark: Equatable {
    enum Kind: Equatable {
        /// Vom Mac gesetzt; `ink`: Es steht Handschrift darin (dann „Typeset“, sonst „×“)
        case ready(ink: Bool)
        /// Ein Auftrag läuft: Streifen mit diesem Text, keine Knöpfe
        case busy(String)
    }
    /// Kennung der Lücke (bei einem Auftrag zum Öffnen: des Auftrags)
    var id: String
    /// Seitenpunkte, alle Seiten untereinander
    var rect: CGRect
    var kind: Kind
}

/// Lücken auf der Leinwand. Zwei Ebenen: Streifen unter der Tinte (`bands`, mit den Seiten skaliert, wie die Treffer der
/// Suche) und Knöpfe darüber (`controls`, nicht skaliert wie die Sprechblasen, damit sie bei jedem Zoom gleich groß und gut
/// zu treffen sind). Nur Anzeige: Antippen erkennt die Leinwand (MarkTapGesture), wie bei den Sprechblasen. Gehört nie zur
/// Zeichnung, also auch nicht in Export oder Teilen
final class GapOverlay {
    enum Button { case close, typeset }

    let bands = UIView()
    let controls = UIView()
    private var marks: [GapMark] = []
    private var layers: [String: CAShapeLayer] = [:]
    private var labels: [String: UILabel] = [:]
    private var buttons: [String: [Button: GapButtonView]] = [:]
    private var scale: CGFloat = 0
    /// Knöpfe nur, wenn man im Dokument schreiben darf
    private var editable = true

    init() {
        for v in [bands, controls] {
            v.isUserInteractionEnabled = false
            v.backgroundColor = .clear
            v.clipsToBounds = false
        }
        bands.layer.anchorPoint = .zero
    }

    var isEmpty: Bool { marks.isEmpty }

    func set(_ list: [GapMark], editable: Bool) {
        guard list != marks || editable != self.editable else { return }
        marks = list
        self.editable = editable
        let ids = Set(list.map(\.id))
        for (id, layer) in layers where !ids.contains(id) {
            layer.removeFromSuperlayer()
            layers[id] = nil
        }
        for (id, label) in labels where !ids.contains(id) {
            label.removeFromSuperview()
            labels[id] = nil
        }
        for (id, views) in buttons where !ids.contains(id) {
            views.values.forEach { $0.removeFromSuperview() }
            buttons[id] = nil
        }
        for mark in list {
            let band = layers[mark.id] ?? {
                let l = CAShapeLayer()
                bands.layer.addSublayer(l)
                layers[mark.id] = l
                return l
            }()
            band.path = UIBezierPath(rect: mark.rect).cgPath
            switch mark.kind {
            case .ready:
                band.fillColor = Palette.gray.withAlphaComponent(0.07).cgColor
                band.strokeColor = Palette.gray.withAlphaComponent(0.55).cgColor
            case .busy:
                band.fillColor = Palette.gray.withAlphaComponent(0.16).cgColor
                band.strokeColor = Palette.gray.withAlphaComponent(0.8).cgColor
            }
            // Text eines laufenden Auftrags
            if case .busy(let text) = mark.kind {
                let label = labels[mark.id] ?? {
                    let l = UILabel()
                    l.font = .systemFont(ofSize: 13, weight: .semibold)
                    // Grauton für Text (das Grau der Leiste ist für Schrift zu hell)
                    l.textColor = Palette.black.withAlphaComponent(0.62)
                    l.textAlignment = .center
                    controls.addSubview(l)
                    labels[mark.id] = l
                    return l
                }()
                label.text = text
                label.accessibilityLabel = text
            } else if let label = labels.removeValue(forKey: mark.id) {
                label.removeFromSuperview()
            }
            // Knöpfe: Typeset bei Handschrift in der Lücke, sonst ×
            var wanted: [Button] = []
            if editable, case .ready(let ink) = mark.kind { wanted = ink ? [.typeset] : [.close] }
            var views = buttons[mark.id] ?? [:]
            for (kind, view) in views where !wanted.contains(kind) {
                view.removeFromSuperview()
                views[kind] = nil
            }
            for kind in wanted where views[kind] == nil {
                let v = GapButtonView(kind)
                controls.addSubview(v)
                views[kind] = v
            }
            buttons[mark.id] = views.isEmpty ? nil : views
        }
        if scale > 0 { layout(scale: scale) }
    }

    /// `s`: Bildschirmpunkte je Seitenpunkt (k · Zoom); `bounds` der Streifen in Seitenpunkten (wie die Seiten)
    func layout(scale s: CGFloat, pageBounds: CGRect? = nil) {
        guard s > 0 else { return }
        scale = s
        if let pageBounds {
            bands.transform = .identity
            bands.bounds = pageBounds
            bands.layer.position = .zero
        }
        bands.transform = CGAffineTransform(scaleX: s, y: s)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for layer in layers.values {
            // Feine Linie auf dem Bildschirm, gleich wie weit gezoomt ist
            layer.lineWidth = 1.2 / s
            layer.lineDashPattern = [NSNumber(value: Double(5 / s)), NSNumber(value: Double(4 / s))]
        }
        CATransaction.commit()
        for mark in marks {
            let r = CGRect(x: mark.rect.minX * s, y: mark.rect.minY * s, width: mark.rect.width * s, height: mark.rect.height * s)
            if let label = labels[mark.id] {
                let h: CGFloat = 20
                label.frame = CGRect(x: r.minX, y: r.height >= h + 8 ? r.midY - h / 2 : r.minY + 2, width: r.width, height: h)
            }
            guard let views = buttons[mark.id] else { continue }
            var x = r.maxX - 10
            for kind in [Button.close, .typeset] {
                guard let v = views[kind] else { continue }
                let size = v.intrinsicContentSize
                x -= size.width
                // Oben in der Lücke; ist sie niedrig, mittig auf ihr
                let y = r.height >= size.height + 12 ? r.minY + 6 : r.midY - size.height / 2
                v.frame = CGRect(x: x, y: y, width: size.width, height: size.height)
                x -= 8
            }
        }
    }

    /// Knopf unter `p` (Inhaltspunkte der Leinwand), mit `padding` Punkten Spielraum für den Finger
    func button(at p: CGPoint, padding: CGFloat) -> (id: String, kind: Button)? {
        for (id, views) in buttons {
            for (kind, v) in views where !v.isHidden && v.frame.insetBy(dx: -padding, dy: -padding).contains(p) {
                return (id, kind)
            }
        }
        return nil
    }

    func view(for id: String, _ kind: Button) -> UIView? { buttons[id]?[kind] }
}

/// Ein Knopf an einer Lücke auf weißem Grund (auch auf dunklen Seiten zu sehen): „Typeset“ blau, „×“ grau
final class GapButtonView: UIView {
    private let label = UILabel()
    private let symbol = UIImageView()
    let kind: GapOverlay.Button

    init(_ kind: GapOverlay.Button) {
        self.kind = kind
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        backgroundColor = .white
        layer.shadowColor = UIColor.black.cgColor
        layer.shadowOpacity = 0.2
        layer.shadowRadius = 2
        layer.shadowOffset = CGSize(width: 0, height: 1)
        layer.borderWidth = 1
        isAccessibilityElement = true
        accessibilityTraits = .button
        switch kind {
        case .typeset:
            layer.borderColor = Palette.blue.withAlphaComponent(0.35).cgColor
            label.text = "Typeset"
            label.font = .systemFont(ofSize: 14, weight: .semibold)
            label.textColor = Palette.blue
            label.textAlignment = .center
            addSubview(label)
            accessibilityLabel = "Typeset the handwriting in this space"
        case .close:
            layer.borderColor = Palette.gray.withAlphaComponent(0.4).cgColor
            symbol.image = UIImage(systemName: "xmark",
                                   withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .bold))
            symbol.tintColor = Palette.black.withAlphaComponent(0.62)
            symbol.contentMode = .center
            addSubview(symbol)
            accessibilityLabel = "Close this space"
        }
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) wird nicht verwendet") }

    override var intrinsicContentSize: CGSize {
        kind == .typeset ? CGSize(width: 80, height: 30) : CGSize(width: 30, height: 30)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        label.frame = bounds
        symbol.frame = bounds
    }
}

/// Ein Auftrag dieses Geräts für eine Lücke, bis sein Ergebnis hier zu sehen ist
struct LocalGapOp {
    /// "open", "resize" oder "close"
    var op: String
    var page: Int? = nil
    var y: CGFloat? = nil
    var h: CGFloat? = nil
    var gap: String? = nil
    var sent = Date()
    /// Der Server hat ihn angenommen (danach zeigt nur noch das neue PDF, dass er erledigt ist)
    var acked = false
}
