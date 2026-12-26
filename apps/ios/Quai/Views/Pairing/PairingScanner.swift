import AVFoundation
import SwiftUI
import UIKit
import VisionKit

/// The camera, reading the QR code Quai Home's console shows (the Camera app reads it too, and opens Quai).
struct PairingScanner: View {
    let found: (PairingLink) -> Void
    let typeCode: () -> Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var camera = Camera.asking
    /// A QR code was read, and it isn't Quai's: said until Quai's is.
    @State private var readAnother = false

    /// What stands between the iPhone and the code.
    enum Camera: Equatable {
        case asking, ready, denied, missing

        /// `supported`: this device can read a code at all (the Simulator can't).
        init(supported: Bool, granted: Bool) {
            self = !supported ? .missing : granted ? .ready : .denied
        }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 18) {
                Group {
                    switch camera {
                    case .asking: Palette.field
                    case .ready: CodeCamera(read: read)
                    case .denied: note(String(localized: "Quai can't use the camera"), String(localized: "Allow it in the iPhone's Settings, or type the code."))
                    case .missing: note(String(localized: "No camera here"), String(localized: "Type the code shown under the QR code."))
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipShape(RoundedRectangle(cornerRadius: 28, style: .continuous))

                Text(readAnother ? "That QR code isn't Quai's. Open iPhones in Quai Home's console." : "In Quai Home's console, on your computer: **iPhones**, then **Pair an iPhone**.")
                    .font(QuaiFont.subheadline)
                    .foregroundStyle(readAnother ? Palette.toFix : Palette.secondaryText)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)

                VStack(spacing: 10) {
                    if camera == .denied, let settings = URL(string: UIApplication.openSettingsURLString) {
                        Button("Open Settings") { openURL(settings) }.buttonStyle(PillButtonStyle())
                    }
                    Button("Type the code instead", action: typeCode).buttonStyle(PillButtonStyle(prominent: false))
                }
            }
            .padding(24)
            .background(Palette.background.ignoresSafeArea())
            .navigationTitle("Scan the QR code")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark") { dismiss() }
                }
            }
        }
        .tint(.quaiAccent)
        .task {
            let supported = DataScannerViewController.isSupported
            // Asked only where it can serve: iOS asks once.
            let granted = supported ? await AVCaptureDevice.requestAccess(for: .video) : false
            camera = Camera(supported: supported, granted: granted)
        }
    }

    private func read(_ text: String) {
        guard let link = PairingLink(scanned: text) else {
            readAnother = true
            return
        }
        found(link)
    }

    private func note(_ title: String, _ message: String) -> some View {
        VStack(spacing: 6) {
            Image(systemName: "camera.fill").font(.system(size: 28)).foregroundStyle(Palette.tertiaryText).padding(.bottom, 6)
            Text(title).font(QuaiFont.headline).foregroundStyle(Palette.primaryText)
            Text(message).font(QuaiFont.subheadline).foregroundStyle(Palette.secondaryText).multilineTextAlignment(.center)
        }
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Palette.field)
    }
}

/// VisionKit's camera, looking for QR codes only; each one is told once.
private struct CodeCamera: UIViewControllerRepresentable {
    let read: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        scanner.delegate = context.coordinator
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
        context.coordinator.read = read
        if !scanner.isScanning { try? scanner.startScanning() }
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    func makeCoordinator() -> Coordinator { Coordinator(read: read) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var read: (String) -> Void

        init(read: @escaping (String) -> Void) { self.read = read }

        func dataScanner(_: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems _: [RecognizedItem]) {
            for case let .barcode(code) in addedItems {
                if let text = code.payloadStringValue { read(text) }
            }
        }
    }
}
