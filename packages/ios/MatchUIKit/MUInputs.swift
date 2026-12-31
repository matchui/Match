import UIKit
#if canImport(MatchCore)
import MatchCore
#endif
import PhotosUI

// Native UIKit controls for every Match input kind. The wire value is the source of truth; a control only
// reports the user's change through the node's tap action and is re-set when the next screen arrives.

final class MUField: UITextField {
    var inset = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
    override func textRect(forBounds b: CGRect) -> CGRect { b.inset(by: inset) }
    override func editingRect(forBounds b: CGRect) -> CGRect { b.inset(by: inset) }
    override func placeholderRect(forBounds b: CGRect) -> CGRect { b.inset(by: inset) }
}

final class MUInputContent: MUContent, UITextFieldDelegate, UITextViewDelegate, PHPickerViewControllerDelegate {
    /// The look's 1 pt outline ("line" is the hairline tone), or none.
    static func outline(_ layer: CALayer, _ look: MUInputLook?) {
        guard let b = look?.border else { layer.borderWidth = 0; return }
        let c = MU.color(b) ?? (b == "line" ? UIColor.label.withAlphaComponent(0.14) : nil)
        layer.borderWidth = c == nil ? 0 : 1
        layer.borderColor = c?.cgColor
    }

    private var kind = ""
    private var input: MatchInput?
    private var control: UIView?
    private var label: UILabel?
    private var placeholder: UILabel?
    private var builtKind = ""
    private static let iso = ISO8601DateFormatter()

    private func send(_ v: String) {
        if let tap = host.node.tap { ctx.onTap(tap.action, v) }
    }

    private func rebuild(_ k: String, style: String?) {
        control?.removeFromSuperview(); control = nil
        label?.removeFromSuperview(); label = nil
        placeholder = nil
        let v: UIView
        switch k {
        case "slider":
            let s = UISlider()
            s.addAction(UIAction { [weak self, weak s] _ in if let s { self?.send(String(format: "%.2f", self?.stepped(Double(s.value)) ?? 0)) } }, for: .valueChanged)
            v = s
        case "slide":
            let s = MUSlideConfirm()
            s.onConfirm = { [weak self] in self?.send(self?.input?.value ?? "1") }
            v = s
        case "stepper":
            let s = UIStepper()
            s.addAction(UIAction { [weak self, weak s] _ in if let s { self?.send(String(Int(s.value.rounded()))) } }, for: .valueChanged)
            v = s
        case "date", "time", "datetime":
            let d = UIDatePicker()
            d.preferredDatePickerStyle = .compact
            d.datePickerMode = k == "time" ? .time : (k == "datetime" ? .dateAndTime : .date)
            d.addAction(UIAction { [weak self, weak d] _ in if let d { self?.send(Self.iso.string(from: d.date)) } }, for: .valueChanged)
            v = d
        case "color":
            let w = UIColorWell()
            w.supportsAlpha = false
            w.addAction(UIAction { [weak self, weak w] _ in if let c = w?.selectedColor { self?.send(MU.hex(c)) } }, for: .valueChanged)
            v = w
        case "pick":
            switch style {
            case "segmented":
                let s = UISegmentedControl()
                s.addAction(UIAction { [weak self, weak s] _ in
                    guard let self, let s, let items = self.input?.items, items.indices.contains(s.selectedSegmentIndex) else { return }
                    self.send(items[s.selectedSegmentIndex].x)
                }, for: .valueChanged)
                v = s
            case "wheel":
                let p = UIPickerView()
                let src = MUPickerSource()
                src.onPick = { [weak self] x in self?.send(x) }
                p.dataSource = src
                p.delegate = src
                objc_setAssociatedObject(p, &MUPickerSource.key, src, .OBJC_ASSOCIATION_RETAIN)
                v = p
            case "inline":
                v = MUInlinePicker()
            default:
                var cfg = UIButton.Configuration.plain()
                cfg.indicator = .popup
                cfg.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 8, bottom: 6, trailing: 4)
                let b = UIButton(configuration: cfg)
                b.showsMenuAsPrimaryAction = true
                b.changesSelectionAsPrimaryAction = false
                v = b
            }
        case "photo":
            var cfg = UIButton.Configuration.plain()
            cfg.image = UIImage(systemName: "photo.on.rectangle.angled")
            cfg.imagePadding = 8
            cfg.contentInsets = .zero
            let b = UIButton(configuration: cfg)
            b.addAction(UIAction { [weak self] _ in self?.pickPhoto() }, for: .touchUpInside)
            v = b
        case "progress":
            v = UIView()
        case "multiline":
            let t = UITextView()
            t.delegate = self
            t.isScrollEnabled = false
            t.textContainerInset = UIEdgeInsets(top: 12, left: 12, bottom: 12, right: 12)
            t.textContainer.lineFragmentPadding = 0
            let ph = UILabel()
            ph.textColor = .placeholderText
            t.addSubview(ph)
            placeholder = ph
            v = t
        default:
            let f = MUField()
            f.delegate = self
            f.addAction(UIAction { [weak self, weak f] _ in
                guard let self, let f, self.input?.live == true, (f.text ?? "") != (self.input?.value ?? "") else { return }
                self.send(f.text ?? "")
            }, for: .editingChanged)
            v = f
        }
        host.addSubview(v)
        control = v
        builtKind = k + "|" + (style ?? "")
    }

    private func stepped(_ v: Double) -> Double {
        guard let i = input, let step = i.step, step > 0 else { return v }
        let lo = i.min ?? 0
        return min(i.max ?? 100, lo + ((v - lo) / step).rounded() * step)
    }

    /// A themed text field draws its label above itself, in the label's own text style.
    private var labelAbove: Bool { label != nil && MU.theme.inputLook != nil && (control is MUField || control is UITextView) }

    private func setFieldLabel(_ t: MatchText?) {
        guard let t else { label?.removeFromSuperview(); label = nil; return }
        setLabel(MU.cased(t))
        label?.font = MU.font(for: t)
        label?.textColor = MU.textColor(t, nodeTone: nil)
    }

    private func setLabel(_ s: String?) {
        guard let s, !s.isEmpty else { label?.removeFromSuperview(); label = nil; return }
        let l = label ?? UILabel()
        if label == nil { host.addSubview(l); label = l }
        l.text = s
        l.font = .preferredFont(forTextStyle: .body)
        l.textColor = .label
    }

    override func configure(_ node: MatchNode) {
        guard case .input(let i) = node.kind else { return }
        input = i
        kind = i.kind ?? "text"
        if builtKind != kind + "|" + (i.pickStyle ?? "") { rebuild(kind, style: i.pickStyle) }
        control?.accessibilityIdentifier = node.id
        let enabled = !(i.off ?? false)
        let tint = MU.color(i.color) ?? MU.tone(node.tone)
        switch control {
        case let s as UISlider:
            s.minimumValue = Float(i.min ?? 0)
            s.maximumValue = Float(i.max ?? 100)
            if !s.isTracking { s.value = Float(Double(i.value ?? "") ?? (i.min ?? 0)) }
            s.isEnabled = enabled
        case let s as MUSlideConfirm:
            s.text = i.placeholder?.renderedString ?? i.label?.renderedString ?? ""
            s.tint = tint ?? .systemRed
            s.enabled = enabled
        case let s as UIStepper:
            s.minimumValue = i.min ?? 0
            s.maximumValue = i.max ?? 100
            s.stepValue = i.step ?? 1
            s.value = Double(i.value ?? "") ?? (i.min ?? 0)
            s.isEnabled = enabled
            setLabel(i.label?.renderedString ?? "\(Int(s.value))")
        case let d as UIDatePicker:
            let date = Self.iso.date(from: i.value ?? "") ?? Date()
            if abs(d.date.timeIntervalSince(date)) > 0.5 { d.date = date }
            d.isEnabled = enabled
            setLabel(i.label?.renderedString)
        case let w as UIColorWell:
            w.selectedColor = MU.color(i.value) ?? MU.tint
            w.isEnabled = enabled
            setLabel(i.label?.renderedString ?? "Color")
        case let s as UISegmentedControl:
            let items = i.items ?? []
            let titles = items.map { $0.label.renderedString }
            let current = (0..<s.numberOfSegments).map { s.titleForSegment(at: $0) ?? "" }
            if current != titles {
                s.removeAllSegments()
                for (n, t) in titles.enumerated() { s.insertSegment(withTitle: t, at: n, animated: false) }
            }
            s.selectedSegmentIndex = items.firstIndex { $0.x == (i.value ?? items.first?.x) } ?? UISegmentedControl.noSegment
            s.isEnabled = enabled
        case let p as UIPickerView:
            let items = i.items ?? []
            if let src = objc_getAssociatedObject(p, &MUPickerSource.key) as? MUPickerSource, src.items != items {
                src.items = items
                p.reloadAllComponents()
            }
            if let idx = items.firstIndex(where: { $0.x == (i.value ?? items.first?.x) }), p.selectedRow(inComponent: 0) != idx { p.selectRow(idx, inComponent: 0, animated: false) }
            p.isUserInteractionEnabled = enabled
        case let p as MUInlinePicker:
            p.set(i.items ?? [], selected: i.value ?? i.items?.first?.x) { [weak self] x in self?.send(x) }
            p.isUserInteractionEnabled = enabled
        case let b as UIButton where kind == "pick":
            let items = i.items ?? []
            let sel = i.value ?? items.first?.x
            b.configuration?.title = items.first { $0.x == sel }?.label.renderedString ?? ""
            b.menu = UIMenu(children: items.map { item in
                UIAction(title: item.label.renderedString, state: item.x == sel ? .on : .off) { [weak self] _ in self?.send(item.x) }
            })
            b.isEnabled = enabled
            setLabel(i.label?.renderedString)
        case let b as UIButton:
            b.configuration?.title = i.label?.renderedString ?? "Choose Photo"
            b.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { a in
                var a = a; a.font = UIFont.systemFont(ofSize: 15, weight: .semibold); return a
            }
            b.isEnabled = enabled
        case let t as UITextView:
            let look = MU.theme.inputLook
            let f = MU.font(size: i.size.map { CGFloat($0) } ?? look?.fontSize ?? 16, weight: look?.weight ?? .regular)
            t.font = f
            t.textColor = MU.color(i.color) ?? look.flatMap { MU.color($0.ink) } ?? .label
            t.backgroundColor = MU.color(i.bg) ?? look.flatMap { MU.color($0.fill) } ?? UIColor.label.withAlphaComponent(0.08)
            t.layer.cornerRadius = i.radius.map { CGFloat($0) } ?? look?.radius ?? 12
            Self.outline(t.layer, look)
            if let look { t.textContainerInset = UIEdgeInsets(top: look.padV, left: 12, bottom: look.padV, right: 12); setFieldLabel(i.label) }
            t.layer.cornerCurve = .continuous
            // A focused field keeps the user's draft unless the app really changed the value.
            if let v = i.value, v != t.text, !(t.isFirstResponder && v == lastSent) { t.text = v }
            placeholder?.text = i.placeholder?.renderedString
            placeholder?.font = f
            placeholder?.isHidden = !t.text.isEmpty
            applyTraits(t, i)
            t.isEditable = enabled
            if i.keyboardDone == true { t.inputAccessoryView = doneBar() } else { t.inputAccessoryView = nil }
            applyFocus(t, i.focus)
        case let f as MUField:
            let look = MU.theme.inputLook
            f.font = MU.font(size: i.size.map { CGFloat($0) } ?? look?.fontSize ?? 16, weight: look?.weight ?? .regular)
            f.textColor = MU.color(i.color) ?? look.flatMap { MU.color($0.ink) } ?? .label
            f.backgroundColor = MU.color(i.bg) ?? look.flatMap { MU.color($0.fill) } ?? UIColor.label.withAlphaComponent(0.08)
            f.layer.cornerRadius = i.radius.map { CGFloat($0) } ?? look?.radius ?? 12
            Self.outline(f.layer, look)
            if look != nil { setFieldLabel(i.label) }
            f.layer.cornerCurve = .continuous
            f.placeholder = i.placeholder?.renderedString
            f.isSecureTextEntry = kind == "password"
            if let v = i.value, v != (f.text ?? ""), !(f.isFirstResponder && v == lastSent) { f.text = v }
            applyTraits(f, i)
            f.isEnabled = enabled
            if i.keyboardDone == true { f.inputAccessoryView = doneBar() } else { f.inputAccessoryView = nil }
            applyFocus(f, i.focus)
        default:
            configureProgress(i, tint: tint)
        }
        if let tint, !(control is UITextView), !(control is MUField) { control?.tintColor = tint }
        host.alpha = CGFloat((node.opacity ?? 1) * (enabled && node.disabled != true ? 1 : 0.45) * (node.hidden == true ? 0 : 1))
    }

    private var lastSent: String?
    private var lastFocus: Bool?

    private func applyFocus(_ v: UIView, _ focus: Bool?) {
        guard focus != lastFocus else { return }
        lastFocus = focus
        guard let focus else { return }
        DispatchQueue.main.async { [weak self, weak v] in
            guard let v else { return }
            // a field made this moment may not be on the screen yet: the next pass asks again
            guard v.window != nil else { self?.lastFocus = nil; return }
            if focus { v.becomeFirstResponder() } else { v.resignFirstResponder() }
        }
    }

    private func applyTraits(_ v: UITextInputTraits & NSObject, _ i: MatchInput) {
        let kb: UIKeyboardType
        switch kind {
        case "email": kb = .emailAddress
        case "number": kb = .decimalPad
        case "url": kb = .URL
        case "phone": kb = .phonePad
        default: kb = .default
        }
        let ct: UITextContentType?
        switch i.contentType {
        case "otp": ct = .oneTimeCode
        case "email": ct = .emailAddress
        case "password": ct = .password
        case "name": ct = .name
        case "url": ct = .URL
        case "phone": ct = .telephoneNumber
        default: ct = nil
        }
        let verbatim = kind == "email" || kind == "url" || kind == "password"
        let cap: UITextAutocapitalizationType
        switch i.autoCap {
        case "none": cap = .none
        case "words": cap = .words
        // Addresses and secrets are never sentence-cased or autocorrected unless the app asks.
        default: cap = verbatim ? .none : .sentences
        }
        let rk: UIReturnKeyType
        switch i.submitLabel {
        case "go": rk = .go
        case "search": rk = .search
        case "send": rk = .send
        case "next": rk = .next
        default: rk = kind == "multiline" ? .default : .done
        }
        let corr: UITextAutocorrectionType = i.autoCorrect == false || (verbatim && i.autoCorrect != true) ? .no : .default
        if let f = v as? UITextField {
            f.keyboardType = kb; f.textContentType = ct; f.autocapitalizationType = cap; f.returnKeyType = rk; f.autocorrectionType = corr
        } else if let t = v as? UITextView {
            t.keyboardType = kb; t.textContentType = ct; t.autocapitalizationType = cap; t.returnKeyType = rk; t.autocorrectionType = corr
        }
    }

    private func doneBar() -> UIToolbar {
        let bar = UIToolbar(frame: CGRect(x: 0, y: 0, width: 320, height: 44))
        bar.items = [UIBarButtonItem(systemItem: .flexibleSpace), UIBarButtonItem(title: "Done", primaryAction: UIAction { [weak self] _ in self?.done() })]
        return bar
    }

    private func done() {
        if let f = control as? UITextField { submit(f.text ?? ""); f.resignFirstResponder() }
        if let t = control as? UITextView { submit(t.text ?? ""); t.resignFirstResponder() }
    }

    private func submit(_ s: String) {
        lastSent = s
        send(s)
    }

    func textFieldShouldReturn(_ f: UITextField) -> Bool {
        submit(f.text ?? "")
        f.resignFirstResponder()
        return true
    }

    func textViewDidChange(_ t: UITextView) {
        placeholder?.isHidden = !t.text.isEmpty
        if input?.live == true, t.text != (input?.value ?? "") { lastSent = t.text; send(t.text) }
        host.invalidateUp()
    }

    // MARK: progress

    private var progressBar: UIProgressView?
    private var spinner: UIActivityIndicatorView?

    private func configureProgress(_ i: MatchInput, tint: UIColor?) {
        guard let box = control else { return }
        if let raw = i.value, let v = Double(raw) {
            spinner?.removeFromSuperview(); spinner = nil
            let p = progressBar ?? UIProgressView(progressViewStyle: .default)
            if progressBar == nil { box.addSubview(p); progressBar = p }
            p.progress = Float(min(max(v, 0), 1))
            p.progressTintColor = tint ?? MU.tint
            setLabel(i.label?.renderedString)
            label?.font = .preferredFont(forTextStyle: .subheadline)
        } else {
            progressBar?.removeFromSuperview(); progressBar = nil
            let s = spinner ?? UIActivityIndicatorView(style: .medium)
            if spinner == nil { box.addSubview(s); spinner = s }
            if let tint { s.color = tint }
            s.startAnimating()
            setLabel(i.label?.renderedString)
            label?.font = .preferredFont(forTextStyle: .footnote)
            label?.textColor = .secondaryLabel
        }
    }

    // MARK: photo

    private func pickPhoto() {
        var cfg = PHPickerConfiguration()
        cfg.filter = .images
        cfg.selectionLimit = 1
        let vc = PHPickerViewController(configuration: cfg)
        vc.delegate = self
        ctx.presenter?.mu_top.present(vc, animated: true)
    }

    nonisolated func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        let provider = results.first?.itemProvider
        Task { @MainActor in
            picker.dismiss(animated: true)
            guard let provider else { return }
            provider.loadDataRepresentation(forTypeIdentifier: "public.image") { data, _ in
                guard let data else { return }
                let url = FileManager.default.temporaryDirectory.appendingPathComponent("match-photo-\(UUID().uuidString).jpg")
                try? data.write(to: url)
                Task { @MainActor [weak self] in self?.send(url.absoluteString) }
            }
        }
    }

    // MARK: layout

    override var greedyW: Bool {
        switch kind {
        case "pick": return input?.pickStyle != nil && input?.pickStyle != "menu" ? true : label != nil
        case "photo": return false
        case "progress": return progressBar != nil
        default: return true
        }
    }

    private func labelSize() -> CGSize {
        guard let l = label, let t = l.text else { return .zero }
        return MU.textSize(t, font: l.font, width: nil, lines: 1)
    }

    private func controlSize(_ w: CGFloat?) -> CGSize {
        guard let c = control else { return .zero }
        switch c {
        case is UISlider: return CGSize(width: w ?? 200, height: max(c.intrinsicContentSize.height, 30))
        case is MUSlideConfirm: return CGSize(width: w ?? 320, height: MUSlideConfirm.height)
        case let t as UITextView:
            let width = w ?? 240
            let lh = t.font?.lineHeight ?? 20, pad = t.textContainerInset.top + t.textContainerInset.bottom
            let fit = t.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
            // `rows`: the fewest and the most lines.
            let low = ceil(lh * CGFloat(input?.min ?? 3) + pad), high = ceil(lh * CGFloat(input?.max ?? 8) + pad)
            return CGSize(width: width, height: min(max(ceil(fit), low), max(low, high)))
        case let f as MUField:
            return CGSize(width: w ?? 240, height: ceil((f.font?.lineHeight ?? 20) + 2 * (MU.theme.inputLook?.padV ?? 12)))
        case is UISegmentedControl: return CGSize(width: w ?? c.intrinsicContentSize.width, height: c.intrinsicContentSize.height)
        case is UIPickerView: return CGSize(width: w ?? 280, height: 180)
        case let p as MUInlinePicker: return CGSize(width: w ?? 280, height: p.height)
        default:
            if kind == "progress" {
                if progressBar != nil { return CGSize(width: w ?? 200, height: 4) }
                return CGSize(width: 20, height: 20)
            }
            let s = c.sizeThatFits(CGSize(width: w ?? 400, height: 400))
            return CGSize(width: ceil(s.width), height: ceil(s.height))
        }
    }

    private var stacked: Bool { kind == "progress" }

    override func lastLineMiddle() -> CGFloat? {
        guard let t = control as? UITextView else { return nil }
        return t.textContainerInset.bottom + (t.font?.lineHeight ?? 20) / 2
    }

    override func measure(_ p: MUProposal) -> CGSize {
        let ls = labelSize()
        if stacked {
            let cs = controlSize(p.w)
            if label == nil { return cs }
            if progressBar != nil { return CGSize(width: p.w ?? max(ls.width, cs.width), height: ls.height + 6 + cs.height) }
            return CGSize(width: max(ls.width, cs.width), height: cs.height + 6 + ls.height)
        }
        if label == nil { return controlSize(p.w) }
        if labelAbove {
            let cs = controlSize(p.w)
            return CGSize(width: cs.width, height: ls.height + (MU.theme.inputLook?.labelGap ?? 6) + cs.height)
        }
        let cs = controlSize(nil)
        return CGSize(width: p.w ?? (ls.width + 8 + cs.width), height: max(ls.height, cs.height))
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        guard let c = control else { return }
        let ls = labelSize()
        if stacked {
            let cs = controlSize(rect.width)
            if let l = label {
                if progressBar != nil {
                    l.frame = CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: ls.height)
                    c.frame = CGRect(x: rect.minX, y: rect.minY + ls.height + 6, width: rect.width, height: cs.height)
                } else {
                    c.frame = CGRect(x: rect.midX - cs.width / 2, y: rect.minY, width: cs.width, height: cs.height)
                    l.frame = CGRect(x: rect.midX - ls.width / 2, y: rect.minY + cs.height + 6, width: ls.width, height: ls.height)
                }
            } else { c.frame = rect }
            progressBar?.frame = c.bounds
            spinner?.center = CGPoint(x: c.bounds.midX, y: c.bounds.midY)
            return
        }
        if let l = label, labelAbove {
            let top = ls.height + (MU.theme.inputLook?.labelGap ?? 6)
            l.frame = CGRect(x: rect.minX, y: rect.minY, width: min(rect.width, ls.width), height: ls.height)
            c.frame = CGRect(x: rect.minX, y: rect.minY + top, width: rect.width, height: max(0, rect.height - top))
        } else if let l = label {
            let cs = controlSize(nil)
            l.frame = CGRect(x: rect.minX, y: rect.midY - ls.height / 2, width: max(0, rect.width - cs.width - 8), height: ls.height)
            c.frame = CGRect(x: rect.maxX - cs.width, y: rect.midY - cs.height / 2, width: cs.width, height: cs.height)
        } else if c is UITextView, rect.height > inner.height {
            // The app gave it less room than its fewest lines: it keeps to that, or the words start above the box.
            c.frame = CGRect(x: rect.minX, y: inner.minY, width: rect.width, height: inner.height)
        } else {
            c.frame = rect
        }
        if let t = c as? UITextView {
            // Past its most lines the field keeps its height and scrolls; until then the page does.
            let scrolls = t.bounds.height > 0 && t.sizeThatFits(CGSize(width: t.bounds.width, height: .greatestFiniteMagnitude)).height > t.bounds.height + 1
            if t.isScrollEnabled != scrolls { t.isScrollEnabled = scrolls }
        }
        if let t = c as? UITextView, let ph = placeholder {
            // Where the text starts, and wrapped like the text (a long placeholder is not cut to one line).
            let ins = t.textContainerInset
            let w = max(0, t.bounds.width - ins.left - ins.right)
            ph.numberOfLines = 0
            let h = min(ph.sizeThatFits(CGSize(width: w, height: .greatestFiniteMagnitude)).height, max(0, t.bounds.height - ins.top - ins.bottom))
            ph.frame = CGRect(x: ins.left, y: ins.top, width: w, height: max(h, ph.font.lineHeight))
        }
    }
}

final class MUPickerSource: NSObject, UIPickerViewDataSource, UIPickerViewDelegate {
    nonisolated(unsafe) static var key = 0
    var items: [MatchChoiceItem] = []
    var onPick: (String) -> Void = { _ in }
    func numberOfComponents(in pickerView: UIPickerView) -> Int { 1 }
    func pickerView(_ pickerView: UIPickerView, numberOfRowsInComponent component: Int) -> Int { items.count }
    func pickerView(_ pickerView: UIPickerView, titleForRow row: Int, forComponent component: Int) -> String? { items[row].label.renderedString }
    func pickerView(_ pickerView: UIPickerView, didSelectRow row: Int, inComponent component: Int) {
        if items.indices.contains(row) { onPick(items[row].x) }
    }
}

/// Inline picker: every option as a row with a checkmark on the selected one.
final class MUInlinePicker: UIView {
    private var rows: [UIButton] = []
    private var items: [MatchChoiceItem] = []
    private var selected: String?
    var height: CGFloat { CGFloat(items.count) * 44 }

    func set(_ items: [MatchChoiceItem], selected: String?, onPick: @escaping (String) -> Void) {
        guard items != self.items || selected != self.selected else { return }
        self.items = items
        self.selected = selected
        rows.forEach { $0.removeFromSuperview() }
        rows = items.map { item in
            var cfg = UIButton.Configuration.plain()
            cfg.title = item.label.renderedString
            cfg.baseForegroundColor = .label
            cfg.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0)
            cfg.image = item.x == selected ? UIImage(systemName: "checkmark") : nil
            cfg.imagePlacement = .trailing
            let b = UIButton(configuration: cfg)
            b.contentHorizontalAlignment = .fill
            b.addAction(UIAction { _ in onPick(item.x) }, for: .touchUpInside)
            addSubview(b)
            return b
        }
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        for (i, b) in rows.enumerated() { b.frame = CGRect(x: 0, y: CGFloat(i) * 44, width: bounds.width, height: 44) }
    }
}

final class MUToggleContent: MUContent {
    private let label = UILabel()
    private let sw = UISwitch()
    private var font: UIFont = .preferredFont(forTextStyle: .body)
    private var string = ""

    override init(host: MUNodeView) {
        super.init(host: host)
        label.numberOfLines = 0
        host.addSubview(label)
        host.addSubview(sw)
        sw.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            // The runtime owns the value: show it again until the next screen says otherwise.
            if case .toggle(let t) = self.host.node.kind { let on = t.on; DispatchQueue.main.async { [weak self] in self?.settle(on) } }
            self.ctx.tap(self.host.node.tap)
        }, for: .valueChanged)
    }

    private func settle(_ before: Bool) {
        if case .toggle(let t) = host.node.kind, t.on == before, sw.isOn != before { sw.setOn(before, animated: true) }
    }

    override var handlesTap: Bool { true }
    override var greedyW: Bool { true }

    override func configure(_ node: MatchNode) {
        guard case .toggle(let t) = node.kind else { return }
        string = MU.cased(t.label)
        font = MU.font(for: t.label)
        label.text = string
        label.font = font
        label.textColor = MU.textColor(t.label, nodeTone: nil)
        if sw.isOn != t.on { sw.setOn(t.on, animated: sw.window != nil) }
        sw.isEnabled = !(t.off ?? false)
        sw.onTintColor = MU.color(node.tint) ?? MU.tint
        sw.accessibilityIdentifier = node.id
        sw.accessibilityHint = node.a11yHint
        sw.accessibilityLabel = node.a11yLabel ?? string
    }

    override func firstBaseline() -> CGFloat? { font.ascender }

    override func measure(_ p: MUProposal) -> CGSize {
        let ss = sw.intrinsicContentSize
        let ls = MU.textSize(string, font: font, width: p.w.map { max(10, $0 - ss.width - 8) }, lines: 0)
        return CGSize(width: p.w ?? (ls.width + 8 + ss.width), height: max(ls.height, ss.height))
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        let ss = sw.intrinsicContentSize
        let ls = MU.textSize(string, font: font, width: max(10, rect.width - ss.width - 8), lines: 0)
        label.frame = CGRect(x: rect.minX, y: MU.px(rect.midY - ls.height / 2), width: ls.width, height: ls.height)
        sw.frame = CGRect(x: rect.maxX - ss.width, y: MU.px(rect.midY - ss.height / 2), width: ss.width, height: ss.height)
    }
}

// MARK: - Slide to confirm (`kind: "slide"`)

/// A capsule the person drags a knob across to confirm something that must not happen by accident
/// (stop a recording). Reaching the end sends "1" once; letting go short of it springs back.
final class MUSlideConfirm: UIView {
    static let height: CGFloat = 64
    var onConfirm: (() -> Void)?
    var text = "" { didSet { label.text = text } }
    var tint: UIColor = .systemRed { didSet { rim.strokeColor = tint.withAlphaComponent(0.55).cgColor } }
    var enabled = true { didSet { alpha = enabled ? 1 : 0.45; pan.isEnabled = enabled } }

    private let track = UIView()
    private let label = UILabel()
    private let knob = UIView()
    private let square = UIView()
    private let rim = CAShapeLayer()
    private lazy var pan = UIPanGestureRecognizer(target: self, action: #selector(dragged(_:)))
    private var offset: CGFloat = 0
    private var fired = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        track.backgroundColor = UIColor.label.withAlphaComponent(0.08)
        addSubview(track)
        label.font = .systemFont(ofSize: 20, weight: .regular)
        label.textColor = .secondaryLabel
        label.textAlignment = .center
        addSubview(label)
        knob.backgroundColor = UIColor { $0.userInterfaceStyle == .dark ? UIColor(white: 0.16, alpha: 1) : UIColor(white: 0.22, alpha: 1) }
        knob.layer.shadowColor = UIColor.black.cgColor
        knob.layer.shadowOpacity = 0.25
        knob.layer.shadowRadius = 6
        knob.layer.shadowOffset = CGSize(width: 0, height: 2)
        rim.fillColor = nil
        rim.lineWidth = 1.5
        knob.layer.addSublayer(rim)
        square.backgroundColor = .white
        square.layer.cornerRadius = 4
        square.layer.cornerCurve = .continuous
        knob.addSubview(square)
        addSubview(knob)
        knob.addGestureRecognizer(pan)
        isAccessibilityElement = true
        accessibilityTraits = .button
    }
    required init?(coder: NSCoder) { fatalError() }

    private var knobD: CGFloat { bounds.height - 8 }
    private var travel: CGFloat { max(0, bounds.width - knobD - 8) }

    override func layoutSubviews() {
        super.layoutSubviews()
        track.frame = bounds
        track.layer.cornerRadius = bounds.height / 2
        track.layer.cornerCurve = .continuous
        let d = knobD
        knob.frame = CGRect(x: 4 + offset, y: 4, width: d, height: d)
        knob.layer.cornerRadius = d / 2
        rim.path = UIBezierPath(ovalIn: knob.bounds.insetBy(dx: 0.75, dy: 0.75)).cgPath
        let s = d * 0.34
        square.frame = CGRect(x: (d - s) / 2, y: (d - s) / 2, width: s, height: s)
        let textX = 4 + d + 8
        label.frame = CGRect(x: textX, y: 0, width: max(0, bounds.width - textX - bounds.height / 2), height: bounds.height)
        label.alpha = travel > 0 ? max(0, 1 - offset / (travel * 0.6)) : 1
        accessibilityLabel = text
    }

    override func accessibilityActivate() -> Bool { confirm(); return true }

    private func confirm() {
        guard enabled, !fired else { return }
        fired = true
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        onConfirm?()
        // The screen that follows replaces this control; if it stays, it resets for the next use.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { [weak self] in self?.reset(animated: true) }
    }

    private func reset(animated: Bool) {
        fired = false
        offset = 0
        let apply = { self.setNeedsLayout(); self.layoutIfNeeded() }
        if animated { UIView.animate(withDuration: 0.45, delay: 0, usingSpringWithDamping: 0.7, initialSpringVelocity: 0, options: [.allowUserInteraction], animations: apply) } else { apply() }
    }

    @objc private func dragged(_ g: UIPanGestureRecognizer) {
        guard !fired else { return }
        switch g.state {
        case .changed:
            offset = min(max(0, g.translation(in: self).x), travel)
            setNeedsLayout(); layoutIfNeeded()
        case .ended, .cancelled, .failed:
            if travel > 0, offset >= travel * 0.92, g.state == .ended {
                offset = travel
                setNeedsLayout(); layoutIfNeeded()
                confirm()
            } else {
                reset(animated: true)
            }
        default: break
        }
    }
}
