import UIKit

/// Dark glass behind white text or symbols: blur plus 50 % black, so the text stays readable on white or
/// colourful photos (the same shade as on the Mac).
final class GlassView: UIView {
    let content = UIView()

    init(cornerRadius: CGFloat) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        let blur = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialDark))
        let shade = UIView()
        shade.backgroundColor = UIColor.black.withAlphaComponent(0.5)
        for view in [blur, shade, content] {
            view.translatesAutoresizingMaskIntoConstraints = false
            addSubview(view)
            NSLayoutConstraint.activate([
                view.leadingAnchor.constraint(equalTo: leadingAnchor),
                view.trailingAnchor.constraint(equalTo: trailingAnchor),
                view.topAnchor.constraint(equalTo: topAnchor),
                view.bottomAnchor.constraint(equalTo: bottomAnchor),
            ])
        }
        blur.isUserInteractionEnabled = false
        shade.isUserInteractionEnabled = false
        layer.cornerRadius = cornerRadius
        layer.cornerCurve = .continuous
        clipsToBounds = true
    }

    required init?(coder: NSCoder) { fatalError("not used") }
}

/// Round button with an SF Symbol on dark glass.
final class RoundButton: UIButton {
    private let glass: GlassView
    private let symbolView = UIImageView()
    private let pointSize: CGFloat

    init(symbol: String, diameter: CGFloat = 50, pointSize: CGFloat = 20, label: String) {
        self.pointSize = pointSize
        glass = GlassView(cornerRadius: diameter / 2)
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        glass.isUserInteractionEnabled = false
        addSubview(glass)
        symbolView.translatesAutoresizingMaskIntoConstraints = false
        symbolView.contentMode = .center
        symbolView.isUserInteractionEnabled = false
        addSubview(symbolView)
        NSLayoutConstraint.activate([
            widthAnchor.constraint(equalToConstant: diameter),
            heightAnchor.constraint(equalToConstant: diameter),
            glass.leadingAnchor.constraint(equalTo: leadingAnchor),
            glass.trailingAnchor.constraint(equalTo: trailingAnchor),
            glass.topAnchor.constraint(equalTo: topAnchor),
            glass.bottomAnchor.constraint(equalTo: bottomAnchor),
            symbolView.centerXAnchor.constraint(equalTo: centerXAnchor),
            symbolView.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
        accessibilityLabel = label
        setSymbol(symbol)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func setSymbol(_ name: String, color: UIColor = .white) {
        let configuration = UIImage.SymbolConfiguration(pointSize: pointSize, weight: .semibold)
        symbolView.image = UIImage(systemName: name, withConfiguration: configuration)?
            .withRenderingMode(.alwaysTemplate)
        symbolView.tintColor = color
    }

    private var spinner: UIActivityIndicatorView?

    /// A spinner instead of the symbol (while the photo for the share sheet loads).
    var isBusy = false {
        didSet {
            guard isBusy != oldValue else { return }
            if isBusy {
                let spinner = UIActivityIndicatorView(style: .medium)
                spinner.color = .white
                spinner.isUserInteractionEnabled = false
                spinner.translatesAutoresizingMaskIntoConstraints = false
                addSubview(spinner)
                NSLayoutConstraint.activate([
                    spinner.centerXAnchor.constraint(equalTo: centerXAnchor),
                    spinner.centerYAnchor.constraint(equalTo: centerYAnchor),
                ])
                spinner.startAnimating()
                self.spinner = spinner
            } else {
                spinner?.removeFromSuperview()
                spinner = nil
            }
            symbolView.isHidden = isBusy
        }
    }

    override var isHighlighted: Bool {
        didSet { symbolView.alpha = isHighlighted ? 0.45 : 1 }
    }
}

/// Capsule button with a symbol and a short text ("Delete 12").
final class PillButton: UIButton {
    private let stack = UIStackView()
    private let iconView = UIImageView()
    private let valueLabel = UILabel()

    init(symbol: String, color: UIColor, textColor: UIColor = .white) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        backgroundColor = color
        layer.cornerRadius = 20
        layer.cornerCurve = .continuous
        iconView.image = UIImage(systemName: symbol,
                                 withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .semibold))?
            .withRenderingMode(.alwaysTemplate)
        iconView.tintColor = textColor
        iconView.contentMode = .center
        valueLabel.font = .monospacedDigitSystemFont(ofSize: 16, weight: .semibold)
        valueLabel.textColor = textColor
        // "Delete 12" is never cut: the date next to it moves or shrinks instead.
        valueLabel.setContentCompressionResistancePriority(.required, for: .horizontal)
        iconView.setContentCompressionResistancePriority(.required, for: .horizontal)
        stack.axis = .horizontal
        stack.spacing = 7
        stack.alignment = .center
        stack.isUserInteractionEnabled = false
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.addArrangedSubview(iconView)
        stack.addArrangedSubview(valueLabel)
        addSubview(stack)
        NSLayoutConstraint.activate([
            heightAnchor.constraint(equalToConstant: 40),
            stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 14),
            stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -15),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
        ])
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    var text: String {
        get { valueLabel.text ?? "" }
        set {
            valueLabel.text = newValue
            valueLabel.isHidden = newValue.isEmpty
            accessibilityLabel = newValue
        }
    }

    override var isHighlighted: Bool {
        didSet { alpha = isHighlighted ? 0.6 : 1 }
    }
}

/// Label with padding on a coloured capsule ("♥ Favorite", "✕ Marked for deletion").
final class BadgeLabel: UILabel {
    private let insets = UIEdgeInsets(top: 5, left: 10, bottom: 5, right: 10)

    init(text: String, color: UIColor) {
        super.init(frame: .zero)
        translatesAutoresizingMaskIntoConstraints = false
        self.text = text
        font = .systemFont(ofSize: 14, weight: .semibold)
        textColor = .white
        backgroundColor = color.withAlphaComponent(0.92)
        layer.cornerRadius = 9
        layer.cornerCurve = .continuous
        clipsToBounds = true
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func drawText(in rect: CGRect) {
        super.drawText(in: rect.inset(by: insets))
    }

    override var intrinsicContentSize: CGSize {
        let size = super.intrinsicContentSize
        return CGSize(width: size.width + insets.left + insets.right, height: size.height + insets.top + insets.bottom)
    }
}

/// The short EXIF line at the bottom left. A tap opens all EXIF data.
final class ExifPillView: UIView {
    let label = UILabel()
    var onTap: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        let glass = GlassView(cornerRadius: 11)
        addSubview(glass)
        label.font = .monospacedDigitSystemFont(ofSize: 15, weight: .medium)
        label.textColor = .white
        label.adjustsFontSizeToFitWidth = true
        label.minimumScaleFactor = 0.7
        label.translatesAutoresizingMaskIntoConstraints = false
        glass.content.addSubview(label)
        NSLayoutConstraint.activate([
            glass.leadingAnchor.constraint(equalTo: leadingAnchor),
            glass.trailingAnchor.constraint(equalTo: trailingAnchor),
            glass.topAnchor.constraint(equalTo: topAnchor),
            glass.bottomAnchor.constraint(equalTo: bottomAnchor),
            label.leadingAnchor.constraint(equalTo: glass.content.leadingAnchor, constant: 14),
            label.trailingAnchor.constraint(equalTo: glass.content.trailingAnchor, constant: -14),
            label.topAnchor.constraint(equalTo: glass.content.topAnchor, constant: 8),
            label.bottomAnchor.constraint(equalTo: glass.content.bottomAnchor, constant: -8),
        ])
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
        isAccessibilityElement = true
        accessibilityTraits = .button
        accessibilityHint = "Shows all EXIF data"
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    var text: String {
        get { label.text ?? "" }
        set {
            label.text = newValue
            label.textColor = .white
            accessibilityLabel = newValue
        }
    }

    func showLoading() {
        label.text = "Reading EXIF …"
        label.textColor = UIColor.white.withAlphaComponent(0.6)
    }

    @objc private func tapped() { onTap?() }
}

/// All EXIF data (second state of the info button, like the second E on the Mac).
final class ExifPanelView: UIView {
    private let textView = UITextView()
    private let closeButton = UIButton(type: .system)
    private var heightConstraint: NSLayoutConstraint!
    var onClose: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        let glass = GlassView(cornerRadius: 14)
        addSubview(glass)
        textView.backgroundColor = .clear
        textView.isEditable = false
        textView.isSelectable = true
        textView.textContainerInset = UIEdgeInsets(top: 14, left: 10, bottom: 14, right: 34)
        textView.indicatorStyle = .white
        textView.translatesAutoresizingMaskIntoConstraints = false
        glass.content.addSubview(textView)
        closeButton.setImage(UIImage(systemName: "xmark.circle.fill",
                                     withConfiguration: UIImage.SymbolConfiguration(pointSize: 22, weight: .regular)),
                             for: .normal)
        closeButton.tintColor = UIColor.white.withAlphaComponent(0.8)
        closeButton.accessibilityLabel = "Close EXIF data"
        closeButton.translatesAutoresizingMaskIntoConstraints = false
        closeButton.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        glass.content.addSubview(closeButton)
        heightConstraint = heightAnchor.constraint(equalToConstant: 300)
        heightConstraint.priority = .defaultLow
        NSLayoutConstraint.activate([
            glass.leadingAnchor.constraint(equalTo: leadingAnchor),
            glass.trailingAnchor.constraint(equalTo: trailingAnchor),
            glass.topAnchor.constraint(equalTo: topAnchor),
            glass.bottomAnchor.constraint(equalTo: bottomAnchor),
            textView.leadingAnchor.constraint(equalTo: glass.content.leadingAnchor),
            textView.trailingAnchor.constraint(equalTo: glass.content.trailingAnchor),
            textView.topAnchor.constraint(equalTo: glass.content.topAnchor),
            textView.bottomAnchor.constraint(equalTo: glass.content.bottomAnchor),
            closeButton.topAnchor.constraint(equalTo: glass.content.topAnchor, constant: 6),
            closeButton.trailingAnchor.constraint(equalTo: glass.content.trailingAnchor, constant: -6),
            closeButton.widthAnchor.constraint(equalToConstant: 36),
            closeButton.heightAnchor.constraint(equalToConstant: 36),
            heightConstraint,
        ])
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func showLoading() {
        textView.attributedText = NSAttributedString(string: "Reading EXIF …", attributes: [
            .font: UIFont.systemFont(ofSize: 15), .foregroundColor: UIColor.white.withAlphaComponent(0.7),
        ])
        updateHeight()
    }

    func show(_ info: PhotoInfo) {
        let text = NSMutableAttributedString()
        let paragraph = NSMutableParagraphStyle()
        paragraph.tabStops = [NSTextTab(textAlignment: .left, location: 128, options: [:])]
        paragraph.headIndent = 128
        paragraph.paragraphSpacing = 4
        let labelAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 14), .foregroundColor: UIColor.white.withAlphaComponent(0.75),
            .paragraphStyle: paragraph,
        ]
        let valueAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 14, weight: .medium), .foregroundColor: UIColor.white,
            .paragraphStyle: paragraph,
        ]
        let headerAttributes: [NSAttributedString.Key: Any] = [
            .font: UIFont.systemFont(ofSize: 12, weight: .semibold), .foregroundColor: UIColor.white.withAlphaComponent(0.7),
        ]
        if info.unavailable {
            text.append(NSAttributedString(string: "The photo is only in iCloud and could not be loaded.\n",
                                           attributes: valueAttributes))
        }
        for (label, value) in info.summary {
            text.append(NSAttributedString(string: label + "\t", attributes: labelAttributes))
            text.append(NSAttributedString(string: value + "\n", attributes: valueAttributes))
        }
        if !info.allGroups.isEmpty {
            let wide = NSMutableParagraphStyle()
            wide.tabStops = [NSTextTab(textAlignment: .left, location: 196, options: [:])]
            wide.headIndent = 196
            wide.paragraphSpacing = 2
            var smallLabel = labelAttributes
            smallLabel[.font] = UIFont.systemFont(ofSize: 12)
            smallLabel[.paragraphStyle] = wide
            var smallValue = valueAttributes
            smallValue[.font] = UIFont.systemFont(ofSize: 12)
            smallValue[.paragraphStyle] = wide
            for (group, fields) in info.allGroups {
                text.append(NSAttributedString(string: "\n" + group + "\n", attributes: headerAttributes))
                for (label, value) in fields {
                    text.append(NSAttributedString(string: label + "\t", attributes: smallLabel))
                    text.append(NSAttributedString(string: value + "\n", attributes: smallValue))
                }
            }
        }
        textView.attributedText = text
        updateHeight()
        textView.setContentOffset(.zero, animated: false)
    }

    private func updateHeight() {
        let width = max(bounds.width, 300)
        let size = textView.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        heightConstraint.constant = size.height
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        updateHeight()
    }

    @objc private func closeTapped() { onClose?() }
}

/// Short message at the bottom that fades away.
final class ToastView: UIView {
    private let label = UILabel()
    private var hideWork: DispatchWorkItem?

    override init(frame: CGRect) {
        super.init(frame: frame)
        translatesAutoresizingMaskIntoConstraints = false
        let glass = GlassView(cornerRadius: 14)
        addSubview(glass)
        label.font = .systemFont(ofSize: 15, weight: .medium)
        label.textColor = .white
        label.numberOfLines = 0
        label.textAlignment = .center
        label.translatesAutoresizingMaskIntoConstraints = false
        glass.content.addSubview(label)
        NSLayoutConstraint.activate([
            glass.leadingAnchor.constraint(equalTo: leadingAnchor),
            glass.trailingAnchor.constraint(equalTo: trailingAnchor),
            glass.topAnchor.constraint(equalTo: topAnchor),
            glass.bottomAnchor.constraint(equalTo: bottomAnchor),
            label.leadingAnchor.constraint(equalTo: glass.content.leadingAnchor, constant: 16),
            label.trailingAnchor.constraint(equalTo: glass.content.trailingAnchor, constant: -16),
            label.topAnchor.constraint(equalTo: glass.content.topAnchor, constant: 10),
            label.bottomAnchor.constraint(equalTo: glass.content.bottomAnchor, constant: -10),
        ])
        alpha = 0
        isUserInteractionEnabled = false
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    var currentText: String { alpha > 0 ? (label.text ?? "") : "" }

    func show(_ text: String, seconds: TimeInterval = 3) {
        label.text = text
        hideWork?.cancel()
        UIView.animate(withDuration: 0.2) { self.alpha = 1 }
        let work = DispatchWorkItem { [weak self] in
            UIView.animate(withDuration: 0.4) { self?.alpha = 0 }
        }
        hideWork = work
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: work)
    }
}
