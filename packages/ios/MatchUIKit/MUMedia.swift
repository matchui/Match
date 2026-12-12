import UIKit
#if canImport(MatchCore)
import MatchCore
#endif
import MapKit
import AVFoundation

// MARK: - URL image

final class MUURLImageContent: MUContent {
    private let view = UIImageView()
    private var image: MatchImage?
    private var url: URL?
    private var task: Task<Void, Never>?
    private var blur: UIVisualEffectView?

    override init(host: MUNodeView) {
        super.init(host: host)
        view.clipsToBounds = true
        view.backgroundColor = UIColor.label.withAlphaComponent(0.1)
        host.addSubview(view)
    }

    deinit { task?.cancel() }

    override func configure(_ node: MatchNode) {
        guard case .image(let i) = node.kind else { return }
        image = i
        view.contentMode = i.fit == "contain" ? .scaleAspectFit : .scaleAspectFill
        if let b = i.blur, b > 0 {
            if blur == nil {
                let ev = UIVisualEffectView(effect: UIBlurEffect(style: .regular))
                view.addSubview(ev)
                blur = ev
            }
        } else { blur?.removeFromSuperview(); blur = nil }
        let u = i.url.flatMap { URL(string: $0) }
        guard u != url else { return }
        url = u
        task?.cancel()
        guard let u else { view.image = nil; return }
        if let img = MUImageCache.shared.get(u) { set(img); return }
        view.image = nil
        task = Task { [weak self] in
            var raw: UIImage?
            if u.isFileURL { raw = (try? Data(contentsOf: u)).flatMap { UIImage(data: $0) } } else if let (data, _) = try? await URLSession.shared.data(from: u) { raw = UIImage(data: data) }
            guard let raw, !Task.isCancelled else { return }
            let img = await raw.byPreparingForDisplay() ?? raw
            MUImageCache.shared.set(img, for: u)
            self?.set(img)
        }
    }

    private func set(_ img: UIImage) {
        let hadImage = view.image != nil
        view.image = img
        view.backgroundColor = .clear
        // With neither a box nor a ratio the size comes from the picture, so the layout has to run again.
        if !hadImage, image?.ratio == nil, image?.h == nil, image?.size == nil { host.invalidateUp() }
    }

    override var greedyW: Bool { image?.fill == true || (image?.w == nil && image?.size == nil) }

    override func measure(_ p: MUProposal) -> CGSize {
        guard let i = image else { return .zero }
        let fixedW = i.fill == true ? nil : (i.w ?? i.size).map { CGFloat($0) }
        let fixedH = (i.h ?? i.size).map { CGFloat($0) }
        let natural: CGFloat? = i.ratio.map { CGFloat($0) } ?? view.image.map { $0.size.height > 0 ? $0.size.width / $0.size.height : 1 }
        if let w = fixedW, let h = fixedH { return CGSize(width: w, height: h) }
        if let h = fixedH { return CGSize(width: p.w ?? (natural.map { h * $0 } ?? h), height: h) }
        let w = fixedW ?? p.w ?? 120
        if let r = natural, r > 0 { return CGSize(width: w, height: w / r) }
        return CGSize(width: w, height: p.h ?? w * 0.6)
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        view.frame = rect
        blur?.frame = view.bounds
        let r = CGFloat(image?.radius ?? 0)
        view.layer.cornerRadius = r >= 999 ? min(rect.width, rect.height) / 2 : r
        view.layer.cornerCurve = .continuous
    }
}

// MARK: - Vector image

final class MUVectorContent: MUContent {
    private let view = MUVectorView()
    private var image: MatchImage?
    private var aspect: CGFloat = 1

    override init(host: MUNodeView) {
        super.init(host: host)
        host.addSubview(view)
    }

    override func configure(_ node: MatchNode) {
        guard case .image(let i) = node.kind else { return }
        image = i
        let v = i.vec.flatMap { ctx.vectors[$0] }
        view.vector = v
        if let v, v.vb.count == 4, v.vb[3] > 0 { aspect = CGFloat(v.vb[2] / v.vb[3]) } else { aspect = 1 }
        view.currentColor = MU.color(i.color) ?? MU.tone(node.tone) ?? .label
        let r = CGFloat(i.radius ?? 0)
        view.layer.cornerRadius = r
        view.layer.masksToBounds = r > 0
        if let rot = i.rot { view.transform = CGAffineTransform(rotationAngle: CGFloat(rot) * .pi / 180) } else if !view.transform.isIdentity { view.transform = .identity }
    }

    override func traitsChanged() { view.setNeedsDisplay() }
    override var greedyW: Bool { image?.fill == true || (image?.w == nil && image?.size == nil && image?.h == nil) }

    override func measure(_ p: MUProposal) -> CGSize {
        guard let i = image else { return .zero }
        let fw = i.fill == true ? nil : (i.w ?? i.size).map { CGFloat($0) }
        let fh = (i.h ?? i.size).map { CGFloat($0) }
        if let w = fw, let h = fh { return CGSize(width: w, height: h) }
        if let h = fh { return CGSize(width: i.fill == true ? (p.w ?? h * aspect) : h * aspect, height: h) }
        let w = fw ?? p.w ?? 120
        return CGSize(width: w, height: w / max(aspect, 0.0001))
    }

    override func layout(_ rect: CGRect, inner: CGRect) {
        let t = view.transform
        view.transform = .identity
        view.frame = rect
        view.transform = t
    }
}

// MARK: - Slots

/// Box sizing shared by map, camera and custom slots: explicit box, else the node frame, else a default height.
class MUBoxContent: MUContent {
    var box: [Double]?
    var defaultHeight: CGFloat { 200 }
    var view: UIView? { nil }

    override var greedyW: Bool { !((box?.first ?? 0) > 0) }
    override var greedyH: Bool { false }

    override func measure(_ p: MUProposal) -> CGSize {
        let bw = box.flatMap { $0.count > 0 && $0[0] > 0 ? CGFloat($0[0]) : nil }
        let bh = box.flatMap { $0.count > 1 && $0[1] > 0 ? CGFloat($0[1]) : nil }
        return CGSize(width: bw ?? p.w ?? 240, height: bh ?? p.h ?? defaultHeight)
    }

    override func layout(_ rect: CGRect, inner: CGRect) { view?.frame = rect }
}

private struct MUMapPin: Decodable {
    let lat: Double
    let lng: Double
    let label: String?
    let icon: String?
    let color: String?
}

private final class MUPinAnnotation: NSObject, MKAnnotation {
    let coordinate: CLLocationCoordinate2D
    let title: String?
    let icon: String?
    let color: UIColor
    @MainActor init(_ p: MUMapPin) {
        coordinate = CLLocationCoordinate2D(latitude: p.lat, longitude: p.lng)
        title = p.label
        icon = p.icon
        color = MU.color(p.color) ?? .systemRed
    }
}

final class MUMapContent: MUBoxContent, MKMapViewDelegate {
    private let map = MKMapView()
    private var props: [String: String] = [:]
    private var routeColor: UIColor = .systemGreen
    private var regionKey = ""

    override init(host: MUNodeView) {
        super.init(host: host)
        map.delegate = self
        map.preferredConfiguration = MKStandardMapConfiguration(elevationStyle: .flat)
        host.addSubview(map)
    }

    override var view: UIView? { map }
    override var chrome: MUChromeDefaults { var d = MUChromeDefaults(); d.clip = true; return d }

    override func configure(_ node: MatchNode) {
        guard case .slot(let s) = node.kind else { return }
        box = s.box
        let p = s.props ?? [:]
        let old = props
        props = p
        let lat = Double(p["lat"] ?? "") ?? 37.3346
        let lng = Double(p["lng"] ?? "") ?? -122.009
        let span = Double(p["span"] ?? "") ?? 0.03
        let key = "\(lat),\(lng),\(span)"
        if key != regionKey {
            regionKey = key
            map.setRegion(MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: lat, longitude: lng), span: MKCoordinateSpan(latitudeDelta: span, longitudeDelta: span)), animated: map.window != nil)
        }
        map.overrideUserInterfaceStyle = p["dark"] == "1" ? .dark : .light
        let isStatic = p["static"] == "1"
        map.isScrollEnabled = !isStatic; map.isZoomEnabled = !isStatic; map.isRotateEnabled = !isStatic; map.isPitchEnabled = !isStatic
        routeColor = MU.color(p["rc"]) ?? UIColor(red: 0.78, green: 0.96, blue: 0.32, alpha: 1)
        if p["pins"] != old["pins"] || map.annotations.isEmpty {
            map.removeAnnotations(map.annotations)
            let pins = p["pins"]?.data(using: .utf8).flatMap { try? JSONDecoder().decode([MUMapPin].self, from: $0) } ?? []
            map.addAnnotations(pins.map { MUPinAnnotation($0) })
        }
        if p["route"] != old["route"] || p["rc"] != old["rc"] {
            map.removeOverlays(map.overlays)
            let pts = p["route"]?.data(using: .utf8).flatMap { try? JSONDecoder().decode([[Double]].self, from: $0) } ?? []
            let coords = pts.compactMap { $0.count >= 2 ? CLLocationCoordinate2D(latitude: $0[0], longitude: $0[1]) : nil }
            if coords.count >= 2 { map.addOverlay(MKPolyline(coordinates: coords, count: coords.count)) }
        }
    }

    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
        let r = MKPolylineRenderer(polyline: line)
        r.strokeColor = routeColor
        r.lineWidth = 5
        r.lineCap = .round
        r.lineJoin = .round
        return r
    }

    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        guard let pin = annotation as? MUPinAnnotation else { return nil }
        if let icon = pin.icon {
            let v = MKAnnotationView(annotation: annotation, reuseIdentifier: nil)
            let size: CGFloat = 28
            v.image = UIGraphicsImageRenderer(size: CGSize(width: size, height: size)).image { _ in
                pin.color.setFill()
                UIBezierPath(ovalIn: CGRect(x: 0, y: 0, width: size, height: size)).fill()
                if let sym = MU.symbol(MU.sfSymbol(icon) ?? icon, size: 13, weight: .bold)?.withTintColor(.white, renderingMode: .alwaysOriginal) {
                    sym.draw(at: CGPoint(x: (size - sym.size.width) / 2, y: (size - sym.size.height) / 2))
                }
            }
            v.layer.shadowOpacity = 0.33
            v.layer.shadowRadius = 3
            v.layer.shadowOffset = .zero
            return v
        }
        let v = MKMarkerAnnotationView(annotation: annotation, reuseIdentifier: nil)
        v.markerTintColor = pin.color
        return v
    }
}

final class MUCameraPreview: UIView {
    private let session = AVCaptureSession()
    private let previewLayer = AVCaptureVideoPreviewLayer()
    private var configured = false
    private var currentPosition: AVCaptureDevice.Position = .back
    private nonisolated(unsafe) var activeDevice: AVCaptureDevice?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .black
        previewLayer.videoGravity = .resizeAspectFill
        previewLayer.session = session
        layer.addSublayer(previewLayer)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        previewLayer.frame = bounds
    }

    func configure(position: AVCaptureDevice.Position, torch: Bool) {
        if !configured || currentPosition != position {
            configured = true
            currentPosition = position
            let status = AVCaptureDevice.authorizationStatus(for: .video)
            if status == .authorized {
                startSession(position: position, torch: torch)
            } else if status == .notDetermined {
                AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                    guard granted else { return }
                    DispatchQueue.main.async { self?.startSession(position: position, torch: torch) }
                }
            }
        } else {
            setTorch(torch)
        }
    }

    private func startSession(position: AVCaptureDevice.Position, torch: Bool) {
        let session = session
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            session.beginConfiguration()
            session.sessionPreset = .high
            for inp in session.inputs { session.removeInput(inp) }
            let device = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: position) ?? AVCaptureDevice.default(for: .video)
            self?.activeDevice = device
            if let device, let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) { session.addInput(input) }
            session.commitConfiguration()
            if !session.isRunning { session.startRunning() }
            self?.setTorch(torch)
        }
    }

    private nonisolated func setTorch(_ on: Bool) {
        guard let device = activeDevice, device.hasTorch else { return }
        do {
            try device.lockForConfiguration()
            device.torchMode = on ? .on : .off
            device.unlockForConfiguration()
        } catch {}
    }

    deinit {
        if session.isRunning {
            let s = session
            DispatchQueue.global(qos: .utility).async { s.stopRunning() }
        }
    }
}

final class MUCameraContent: MUBoxContent {
    private let preview = MUCameraPreview()

    override init(host: MUNodeView) {
        super.init(host: host)
        host.addSubview(preview)
    }

    override var view: UIView? { preview }
    override var defaultHeight: CGFloat { 280 }
    override var chrome: MUChromeDefaults { var d = MUChromeDefaults(); d.clip = true; return d }

    override func configure(_ node: MatchNode) {
        guard case .slot(let s) = node.kind else { return }
        box = s.box
        let p = s.props ?? [:]
        preview.configure(position: p["facing"] == "front" ? .front : .back, torch: p["torch"] == "1")
    }
}

/// App-provided native view (MUContext.slot); an unknown slot shows its label as a placeholder.
final class MUSlotContent: MUBoxContent {
    private var custom: UIView?
    private var name = ""
    private var placeholder: UILabel?

    override var view: UIView? { custom ?? placeholder }

    /// In a row, a slot view with a width of its own (an avatar, a button) hugs it, as on web and Android;
    /// anywhere else, and for a view with none (a map, a chart), the slot fills.
    private var hugWidth: CGFloat? {
        guard host.env.inRow, let w = (custom as? MUSlotHugging)?.idealSlotWidth, w > 0 else { return nil }
        return w
    }

    override var greedyW: Bool { (box?.first ?? 0) > 0 ? false : hugWidth == nil }

    override func measure(_ p: MUProposal) -> CGSize {
        let bw = box.flatMap { $0.count > 0 && $0[0] > 0 ? CGFloat($0[0]) : nil }
        let bh = box.flatMap { $0.count > 1 && $0[1] > 0 ? CGFloat($0[1]) : nil }
        let w: CGFloat
        if let bw {
            w = bw
        } else if let hw = hugWidth {
            w = min(hw, p.w ?? hw)
        } else {
            w = p.w ?? 240
        }
        if let h = bh ?? p.h { return CGSize(width: w, height: h) }
        if let c = custom {
            let ih = c.intrinsicContentSize.height
            if ih != UIView.noIntrinsicMetric { return CGSize(width: w, height: ih) }
            if !c.constraints.isEmpty {
                let fitted = c.systemLayoutSizeFitting(
                    CGSize(width: w, height: UIView.layoutFittingCompressedSize.height),
                    withHorizontalFittingPriority: .required,
                    verticalFittingPriority: .fittingSizeLevel
                ).height
                if fitted > 0 { return CGSize(width: w, height: ceil(fitted)) }
            }
        }
        return CGSize(width: w, height: 44)
    }

    /// A slot view that states a height gets exactly that (zero included: an app may draw nothing for a slot).
    override var defaultHeight: CGFloat {
        guard let h = custom?.intrinsicContentSize.height, h != UIView.noIntrinsicMetric else { return 44 }
        return h
    }

    override func configure(_ node: MatchNode) {
        guard case .slot(let s) = node.kind else { return }
        box = s.box
        if s.name != name || custom == nil {
            name = s.name
            custom?.removeFromSuperview()
            custom = ctx.slot(s)
            if let c = custom { host.addSubview(c) }
        } else if let c = custom as? MUSlotUpdating {
            c.update(slot: s)
        }
        if custom == nil {
            let l = placeholder ?? UILabel()
            if placeholder == nil { l.textAlignment = .center; l.textColor = .secondaryLabel; l.font = .preferredFont(forTextStyle: .footnote); host.addSubview(l); placeholder = l }
            l.text = s.label?.renderedString ?? s.name
        } else { placeholder?.removeFromSuperview(); placeholder = nil }
    }
}

/// A slot view with a natural width adopts this so a row can hug it. Computed once per content change,
/// never during layout.
@MainActor public protocol MUSlotHugging: AnyObject {
    var idealSlotWidth: CGFloat? { get }
}

/// A slot view that wants later slot values (state, value, props) adopts this.
@MainActor public protocol MUSlotUpdating: AnyObject {
    func update(slot: MatchSlot)
}

public extension MatchSlot {
    /// The fixed host size the core asked for (`box:[w,h]`); zero leaves that axis free.
    var boxSize: (width: CGFloat?, height: CGFloat?) {
        let b = box ?? []
        let w = b.count > 0 && b[0] > 0 ? CGFloat(b[0]) : nil
        let h = b.count > 1 && b[1] > 0 ? CGFloat(b[1]) : nil
        return (w, h)
    }

    /// Typed accessor for key/value props emitted by a screen (`"p": { ... }`).
    func prop(_ key: String) -> String? { (props ?? [:])[key] }

    func boolProp(_ key: String) -> Bool {
        let v = prop(key)
        return v == "1" || v == "true"
    }
}

/// Wraps any `UIView` so `MUSlotContent` updates it automatically on later renders without
/// requiring the view itself to conform to `MUSlotUpdating` or maintaining a manual view cache.
@MainActor
public final class MUSlotBox<Content: UIView>: UIView, MUSlotUpdating, MUSlotHugging {
    public let content: Content
    private let onUpdate: (Content, MatchSlot) -> Void

    public init(_ content: Content, update: @escaping (Content, MatchSlot) -> Void) {
        self.content = content
        self.onUpdate = update
        super.init(frame: .zero)
        backgroundColor = .clear
        addSubview(content)
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { fatalError("made in code") }

    public var idealSlotWidth: CGFloat? { (content as? MUSlotHugging)?.idealSlotWidth }

    public func update(slot: MatchSlot) {
        onUpdate(content, slot)
        invalidateIntrinsicContentSize()
        setNeedsLayout()
        muSlotSizeChanged()
    }

    public override var intrinsicContentSize: CGSize { content.intrinsicContentSize }
    public override func sizeThatFits(_ size: CGSize) -> CGSize { content.sizeThatFits(size) }
    public override func layoutSubviews() {
        super.layoutSubviews()
        content.frame = bounds
    }
}

/// Base class for width-dependent UIKit slot views: tracks the last laid-out width, exposes
/// `intrinsicContentSize` from `slotHeight(forWidth:)`, and notifies the Match layout when height changes.
@MainActor
open class MUSlotSizingView: UIView {
    private var lastWidth: CGFloat = 0
    private var cachedHeight: CGFloat = 0

    open func slotHeight(forWidth width: CGFloat) -> CGFloat { 0 }
    open func layoutSlotContent(width: CGFloat, height: CGFloat) {}

    public func slotSizeChanged() {
        let w = bounds.width > 0 ? bounds.width : (lastWidth > 0 ? lastWidth : 360)
        cachedHeight = slotHeight(forWidth: w)
        invalidateIntrinsicContentSize()
        setNeedsLayout()
        muSlotSizeChanged()
    }

    open override var intrinsicContentSize: CGSize {
        let w = bounds.width > 0 ? bounds.width : (lastWidth > 0 ? lastWidth : 360)
        return CGSize(width: UIView.noIntrinsicMetric, height: slotHeight(forWidth: w))
    }

    open override func sizeThatFits(_ size: CGSize) -> CGSize {
        let w = size.width > 0 ? size.width : 360
        return CGSize(width: w, height: slotHeight(forWidth: w))
    }

    open override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0 else { return }
        let h = slotHeight(forWidth: bounds.width)
        layoutSlotContent(width: bounds.width, height: h)
        if abs(bounds.width - lastWidth) > 0.5 || abs(h - cachedHeight) > 0.5 {
            lastWidth = bounds.width
            cachedHeight = h
            invalidateIntrinsicContentSize()
            muSlotSizeChanged()
        }
    }
}
