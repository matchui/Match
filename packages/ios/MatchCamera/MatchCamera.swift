import AVFoundation
import UIKit

// The live camera behind `<Camera>`. A target of its own, so only an app that shows a camera names it: Apple asks every app
// whose code does for NSCameraUsageDescription in its Info.plist. At launch: `MUCamera.view = MatchCamera.view`
// (`MatchCameraSlot.view = …` for the SwiftUI renderer).

@MainActor public enum MatchCamera {
    /// The preview for these settings: `current` again when it is one of ours, else a new one.
    public static func view(_ current: UIView?, front: Bool, torch: Bool) -> UIView {
        let preview = current as? MatchCameraPreview ?? MatchCameraPreview()
        preview.configure(position: front ? .front : .back, torch: torch)
        return preview
    }
}

final class MatchCameraPreview: UIView {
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
