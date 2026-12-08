import SwiftUI

@main
struct BoulderCamApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate

    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
                .statusBarHidden()
                .persistentSystemOverlays(.hidden)
        }
    }
}

/// iPhone and iPad stay upright (the camera frames are stored for portrait).
/// On a Mac the window is landscape, so the picture can fill the height of
/// the screen with the controls beside it. Info.plist allows landscape on iPad
/// only for that; here it is limited again.
final class AppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication,
                     supportedInterfaceOrientationsFor window: UIWindow?) -> UIInterfaceOrientationMask {
        ProcessInfo.processInfo.isiOSAppOnMac ? .landscape : .portrait
    }
}

struct ContentView: View {
    @StateObject private var cam = CameraEngine()
    @Environment(\.scenePhase) private var scenePhase
    @AppStorage("verzoegerungSekunden") private var savedDelay = CameraEngine.defaultDelay
    // Digital zoom: the part of the picture shown (live and replay alike) and
    // later saved. The buffer always keeps the whole picture.
    @AppStorage("zoom") private var zoom = 1.0
    @AppStorage("zoomX") private var zoomX = 0.5
    @AppStorage("zoomY") private var zoomY = 0.5
    @State private var pinchStart: Double?
    @State private var dragStart: CGPoint?
    @State private var replaySize = CGSize(width: 300, height: 400)
    @State private var viewSize = CGSize(width: 390, height: 844)
    /// Double tap on the small picture swaps it with the big one: the live
    /// picture fills the screen (for aiming), the replay gets small.
    @State private var liveBig = false
    @State private var flashDelay = false
    @State private var flashToken = 0
    /// One device, or the camera / screen role of two devices.
    @AppStorage("modus") private var modeRaw = CameraEngine.Mode.solo.rawValue
    /// Camera role: film with the back camera instead of the front camera.
    @AppStorage("kameraHinten") private var cameraBack = false

    /// On a Mac (the iPad app on Apple silicon) the laptop's own camera films
    /// (landscape, no back camera), or the Mac shows the picture of a phone.
    /// It has no volume buttons for the delay: − / + instead.
    static let onMac = ProcessInfo.processInfo.isiOSAppOnMac

    private var mode: CameraEngine.Mode { CameraEngine.Mode(rawValue: modeRaw) ?? .solo }

    /// − / + buttons for the delay where the volume buttons do not work.
    private var showsStepButtons: Bool { mode == .bildschirm || Self.onMac }

    static let maxZoom = 5.0

    private var crop: CGRect {
        let w = 1 / max(zoom, 1)
        let x = min(max(zoomX - w / 2, 0), 1 - w)
        let y = min(max(zoomY - w / 2, 0), 1 - w)
        return CGRect(x: x, y: y, width: w, height: w)
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
                .background(GeometryReader { g in
                    Color.clear
                        .onAppear { viewSize = g.size }
                        .onChange(of: g.size) { _, size in viewSize = size }
                })
            if cam.permissionDenied && mode != .bildschirm {
                permissionHint
            } else if mode == .kamera {
                cameraRole
            } else if viewSize.width > viewSize.height {
                // Wide window (Mac): the picture fills the height, controls on the left.
                HStack(spacing: 0) {
                    sidePanel
                    mainPicture.frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            } else {
                VStack(spacing: 0) {
                    topBar
                    if mode == .bildschirm { peerStatus }
                    Spacer(minLength: 0)
                    mainPicture
                    Spacer(minLength: 0)
                    bottomBar
                }
            }
        }
        .onAppear {
            UIApplication.shared.isIdleTimerDisabled = true
            cam.setDelay(savedDelay)
            activate()
        }
        .onChange(of: scenePhase) { _, phase in
            switch phase {
            case .active:
                UIApplication.shared.isIdleTimerDisabled = true
                activate()
            case .background:
                cam.stop()
            default:
                break
            }
        }
        .onChange(of: cam.delay) { _, d in savedDelay = d }
        .onChange(of: modeRaw) { _, _ in activate() }
        .onChange(of: cameraBack) { _, _ in activate() }
        .onChange(of: cam.delayChangeCount) { _, _ in
            flashToken += 1
            let token = flashToken
            withAnimation(.easeOut(duration: 0.15)) { flashDelay = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
                if flashToken == token { withAnimation(.easeIn(duration: 0.3)) { flashDelay = false } }
            }
        }
    }

    private func activate() { cam.activate(mode: mode, back: cameraBack && !Self.onMac) }

    // MARK: Two devices

    /// Menu to choose one device or a role of two devices.
    private var modeMenu: some View {
        Menu {
            Picker("Geräte", selection: $modeRaw) {
                Label("Nur dieses Gerät", systemImage: Self.onMac ? "laptopcomputer" : "iphone")
                    .tag(CameraEngine.Mode.solo.rawValue)
                Label("Zwei Geräte: dieses filmt", systemImage: "video")
                    .tag(CameraEngine.Mode.kamera.rawValue)
                Label("Zwei Geräte: dieses zeigt", systemImage: "play.rectangle")
                    .tag(CameraEngine.Mode.bildschirm.rawValue)
            }
        } label: {
            Image(systemName: mode == .solo ? (Self.onMac ? "laptopcomputer" : "iphone")
                                            : "iphone.radiowaves.left.and.right")
                .font(.system(.body, design: .rounded).weight(.medium))
                .frame(width: 22)
                .padding(.horizontal, 12).padding(.vertical, 8)
                .background(Color.white.opacity(0.12), in: Capsule())
        }
    }

    /// Shown on the screen device: is a camera connected?
    private var peerStatus: some View {
        HStack(spacing: 6) {
            Circle().fill(cam.peerName == nil ? Color.orange : Color.green).frame(width: 8, height: 8)
            Text(cam.peerName.map { "Kamera: \($0)" } ?? "Suche das Kamera-Gerät …")
        }
        .font(.footnote)
        .foregroundStyle(.white.opacity(0.8))
        .padding(.top, 6)
    }

    /// This device only films and sends the picture to the screen device.
    private var cameraRole: some View {
        VStack(spacing: 12) {
            HStack(spacing: 14) {
                Label("Dieses Gerät filmt", systemImage: "video.fill")
                    .font(.system(.body, design: .rounded).weight(.medium))
                Spacer()
                if !Self.onMac {        // a Mac has only the camera in the lid
                    Button { cameraBack.toggle() } label: {
                        Image(systemName: "arrow.triangle.2.circlepath.camera")
                            .font(.system(.body, design: .rounded).weight(.medium))
                            .padding(.horizontal, 12).padding(.vertical, 8)
                            .background(Color.white.opacity(0.12), in: Capsule())
                    }
                }
                modeMenu
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            Spacer(minLength: 0)
            LiveView(engine: cam, crop: CGRect(x: 0, y: 0, width: 1, height: 1))
                .aspectRatio(cam.aspect, contentMode: .fit)
                .scaleEffect(x: cam.liveMirrored ? -1 : 1, y: 1)
            Spacer(minLength: 0)
            VStack(spacing: 6) {
                HStack(spacing: 6) {
                    Circle().fill(cam.peerName == nil ? Color.orange : Color.green).frame(width: 8, height: 8)
                    Text(cam.peerName.map { "Sendet an \($0)" } ?? "Wartet auf das Bildschirm-Gerät …")
                }
                if cam.peerName == nil {
                    Text("Dort BoulderCam öffnen und oben „Zwei Geräte: dieses zeigt“ wählen.")
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.white.opacity(0.6))
                }
            }
            .font(.footnote)
            .padding(.horizontal, 24)
            .padding(.bottom, 12)
        }
        .foregroundStyle(.white)
    }

    // MARK: Pictures
    // The delayed picture is never mirrored (it looks like a played-back video);
    // the live picture is mirrored like a selfie camera. Usually the replay is
    // big and the live picture small; a double tap swaps them.

    private var mainPicture: some View {
        Group {
            if liveBig {
                LiveView(engine: cam, crop: crop)
                    .scaleEffect(x: cam.liveMirrored ? -1 : 1, y: 1)
                    .overlay(alignment: .bottomLeading) { pictureTag("LIVE").padding(6) }
            } else {
                ReplayView(engine: cam, crop: crop)
            }
        }
        .aspectRatio(cam.aspect, contentMode: .fit)
        .background(GeometryReader { g in
            Color.clear
                .onAppear { replaySize = g.size }
                .onChange(of: g.size) { _, size in replaySize = size }
        })
        .overlay(alignment: .topLeading) { recordingBadge.padding(10) }
        .overlay { waitingHint }
        .overlay { delayFlash }
        .overlay(alignment: .bottom) { toastView.padding(.bottom, 16) }
        .contentShape(Rectangle())
        .gesture(zoomGesture)
        // Double tap: on the replay back to the whole picture, on the big live picture back to the replay.
        .onTapGesture(count: 2) { if liveBig { swapPictures() } else { resetZoom() } }
    }

    private func swapPictures() {
        liveBig.toggle()       // no animation: the video layers move to the other view at once
    }

    /// The small picture next to the record button (live, or the replay
    /// after a swap). Double tap swaps.
    private func smallPicture(width: CGFloat) -> some View {
        Group {
            if liveBig {
                ReplayView(engine: cam, crop: crop)
                    .overlay(alignment: .bottomLeading) { pictureTag("−" + Self.label(cam.delay)) }
                    .overlay { smallCountdown }
            } else {
                LiveView(engine: cam, crop: crop)
                    .scaleEffect(x: cam.liveMirrored ? -1 : 1, y: 1)
                    .overlay(alignment: .bottomLeading) { pictureTag("LIVE") }
            }
        }
        .aspectRatio(cam.aspect, contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .frame(width: width, height: width / max(cam.aspect, 0.1), alignment: .leading)
        .contentShape(Rectangle())
        .onTapGesture(count: 2) { swapPictures() }
    }

    private func pictureTag(_ text: String) -> some View {
        Text(text)
            .font(.system(size: 10, weight: .bold, design: .rounded))
            .padding(.horizontal, 5).padding(.vertical, 2)
            .background(.black.opacity(0.5), in: Capsule())
            .padding(5)
    }

    /// Seconds until the replay starts, in the small replay picture.
    @ViewBuilder private var smallCountdown: some View {
        let remaining = Int((Double(cam.delay) - cam.bufferedSeconds).rounded(.up))
        if remaining > 0 && (mode != .bildschirm || cam.peerName != nil) {
            Text("\(remaining)")
                .font(.system(size: 28, weight: .light, design: .rounded).monospacedDigit())
                .foregroundStyle(.white)
        }
    }

    /// Two fingers zoom, one finger moves the zoomed part.
    private var zoomGesture: some Gesture {
        let pinch = MagnifyGesture()
            .onChanged { value in
                let start = pinchStart ?? zoom
                pinchStart = start
                zoom = min(max(start * Double(value.magnification), 1), Self.maxZoom)
                clampCenter()
            }
            .onEnded { _ in pinchStart = nil }
        let drag = DragGesture(minimumDistance: 5)
            .onChanged { value in
                guard zoom > 1.01 else { return }
                let start = dragStart ?? CGPoint(x: zoomX, y: zoomY)
                dragStart = start
                // On the mirrored live picture the finger moves the other way.
                let dx = liveBig && cam.liveMirrored ? -value.translation.width : value.translation.width
                zoomX = Double(start.x) - Double(dx / max(replaySize.width, 1)) / zoom
                zoomY = Double(start.y) - Double(value.translation.height / max(replaySize.height, 1)) / zoom
                clampCenter()
            }
            .onEnded { _ in dragStart = nil }
        return SimultaneousGesture(pinch, drag)
    }

    private func clampCenter() {
        let half = 0.5 / max(zoom, 1)
        zoomX = min(max(zoomX, half), 1 - half)
        zoomY = min(max(zoomY, half), 1 - half)
    }

    private func resetZoom() {
        withAnimation(.easeOut(duration: 0.2)) {
            zoom = 1
            zoomX = 0.5
            zoomY = 0.5
        }
    }

    @ViewBuilder private var recordingBadge: some View {
        if cam.isRecording {
            TimelineView(.periodic(from: cam.recordingStart, by: 1)) { context in
                let limit = cam.recordingLimit
                let s = min(limit, max(0, Int(context.date.timeIntervalSince(cam.recordingStart))))
                Label(String(format: "%d:%02d / %d:%02d", s / 60, s % 60, limit / 60, limit % 60),
                      systemImage: "circle.fill")
                    .font(.system(.subheadline, design: .rounded).weight(.semibold).monospacedDigit())
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .background(.red, in: Capsule())
                    .foregroundStyle(.white)
            }
        }
    }

    @ViewBuilder private var waitingHint: some View {
        let remaining = Int((Double(cam.delay) - cam.bufferedSeconds).rounded(.up))
        if mode == .bildschirm && cam.peerName == nil && cam.bufferedSeconds == 0 && !flashDelay {
            VStack(spacing: 8) {
                Image(systemName: "iphone.radiowaves.left.and.right").font(.system(size: 44, weight: .light))
                Text("Am anderen Gerät BoulderCam öffnen\nund oben „Zwei Geräte: dieses filmt“ wählen.")
                    .font(.footnote)
                    .multilineTextAlignment(.center)
                    .foregroundStyle(.secondary)
            }
            .foregroundStyle(.white)
            .padding(24)
        } else if remaining > 0 && !flashDelay && !liveBig {
            VStack(spacing: 6) {
                Text("\(remaining)")
                    .font(.system(size: 64, weight: .light, design: .rounded).monospacedDigit())
                Text("Sekunden bis zur Wiederholung")
                    .font(.footnote)
                    .foregroundStyle(.secondary)
            }
            .foregroundStyle(.white)
        }
    }

    @ViewBuilder private var delayFlash: some View {
        if flashDelay {
            Text("−\(Self.label(cam.delay))")
                .font(.system(size: 56, weight: .semibold, design: .rounded).monospacedDigit())
                .padding(.horizontal, 24).padding(.vertical, 12)
                .background(.black.opacity(0.55), in: RoundedRectangle(cornerRadius: 20))
                .foregroundStyle(.orange)
                .transition(.opacity)
        }
    }

    @ViewBuilder private var toastView: some View {
        if let text = cam.toast {
            Text(text)
                .font(.callout)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(.ultraThinMaterial, in: Capsule())
                .padding(.horizontal, 16)
                .transition(.opacity)
        }
    }

    // MARK: Bars

    private var topBar: some View {
        HStack(spacing: 10) {
            delayMenu
            if showsStepButtons {
                // No volume buttons here (iOS gives them only to a running camera,
                // a Mac has none).
                HStack(spacing: 4) {
                    stepButton("minus", -1)
                    stepButton("plus", +1)
                }
            }
            Spacer()
            zoomButton
            modeMenu
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 16)
        .padding(.top, 8)
    }

    /// Controls in a column left of the picture (wide window, e.g. on a Mac).
    private var sidePanel: some View {
        let width = min(max(220, viewSize.height * 0.32), 340)
        return VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                delayMenu
                Spacer(minLength: 0)
                modeMenu
            }
            if showsStepButtons {
                HStack(spacing: 6) {
                    stepButton("minus", -1)
                    stepButton("plus", +1)
                    Spacer(minLength: 0)
                    zoomButton
                }
            } else {
                zoomButton
            }
            if mode == .bildschirm { peerStatus }
            Spacer(minLength: 0)
            smallPicture(width: width - 32)
            HStack {
                Spacer()
                recordButton
                Spacer()
            }
            hintText
                .frame(maxWidth: .infinity)
                .multilineTextAlignment(.center)
        }
        .foregroundStyle(.white)
        .padding(16)
        .frame(width: width)
    }

    private var delayMenu: some View {
        Menu {
                Picker("Verzögerung", selection: Binding(get: { cam.delay }, set: { cam.setDelay($0) })) {
                    // The menu offers round values; the volume buttons go in 2-s steps.
                    ForEach(Array(Set(Array(stride(from: 10, through: 120, by: 10)) + [cam.delay])).sorted(),
                            id: \.self) { d in
                        Text("\(Self.label(d)) verzögert").tag(d)
                    }
                }
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "clock.arrow.circlepath")
                    Text("\(Self.label(cam.delay)) verzögert")
                        .monospacedDigit()
                }
                .font(.system(.body, design: .rounded).weight(.medium))
                .padding(.horizontal, 14).padding(.vertical, 8)
                .background(Color.white.opacity(0.12), in: Capsule())
        }
    }

    @ViewBuilder private var zoomButton: some View {
            if zoom > 1.01 {
                // Shows the zoom; tapping it goes back to the whole picture.
                Button { resetZoom() } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "plus.magnifyingglass")
                        Text(zoom.formatted(.number.precision(.fractionLength(1))) + "×")
                            .monospacedDigit()
                    }
                    .font(.system(.body, design: .rounded).weight(.medium))
                    .padding(.horizontal, 14).padding(.vertical, 8)
                    .background(Color.white.opacity(0.12), in: Capsule())
                }
            }
    }

    private func stepButton(_ symbol: String, _ direction: Int) -> some View {
        Button { cam.stepDelay(direction) } label: {
            Image(systemName: symbol)
                .font(.system(.body, design: .rounded).weight(.semibold))
                .frame(width: 32, height: 32)
                .background(Color.white.opacity(0.12), in: Circle())
        }
    }

    /// The small live picture grows with the screen (about a third of the width,
    /// so on an iPad or a Mac it is well visible).
    private var liveWidth: CGFloat { min(max(110, viewSize.width * 0.32), 360) }

    private var bottomBar: some View {
        VStack(spacing: 8) {
            HStack(alignment: .center) {
                smallPicture(width: liveWidth)
                Spacer()
                recordButton
                Spacer()
                Color.clear.frame(width: liveWidth, height: 1)
            }
            hintText
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 16)
        .padding(.bottom, 8)
    }

    private var recordButton: some View {
                Button { cam.toggleRecording(crop: crop) } label: {
                    ZStack {
                        Circle().stroke(.white, lineWidth: 4).frame(width: 76, height: 76)
                        if cam.isRecording {
                            RoundedRectangle(cornerRadius: 6).fill(.red).frame(width: 30, height: 30)
                        } else {
                            Circle().fill(.red).frame(width: 62, height: 62)
                        }
                    }
                }
    }

    private var hintText: some View {
            Text(cam.isRecording ? "Nimmt die Wiederholung auf · höchstens \(Self.label(cam.recordingLimit))"
                                 : liveBig ? "Live-Bild groß · doppelt tippen tauscht zurück"
                                 : showsStepButtons ? "− / + ändert die Verzögerung"
                                 : "Lauter / Leiser ändert die Verzögerung")
                .font(.footnote)
                .foregroundStyle(.white.opacity(0.6))
    }

    private var permissionHint: some View {
        VStack(spacing: 16) {
            Image(systemName: "video.slash").font(.system(size: 44))
            Text("BoulderCam braucht Zugriff auf die Kamera.")
            Button("Einstellungen öffnen") {
                if let url = URL(string: UIApplication.openSettingsURLString) {
                    UIApplication.shared.open(url)
                }
            }
            .buttonStyle(.borderedProminent)
        }
        .foregroundStyle(.white)
        .padding(32)
    }

    static func label(_ seconds: Int) -> String {
        if seconds < 60 { return "\(seconds) s" }
        if seconds % 60 == 0 { return "\(seconds / 60) min" }
        return String(format: "%d:%02d min", seconds / 60, seconds % 60)
    }
}
