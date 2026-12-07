import AVFoundation
import MultipeerConnectivity
import UIKit

/// Connects two devices running BoulderCam directly, over Apple's peer-to-peer
/// Wi-Fi (no internet and no router needed, so it also works in a gym).
/// The camera device announces itself, the screen device looks for it and
/// connects by itself as soon as both have the app open.
final class PeerLink: NSObject, MCSessionDelegate, MCNearbyServiceAdvertiserDelegate,
                      MCNearbyServiceBrowserDelegate, @unchecked Sendable {
    enum Role { case camera, screen }

    /// Must match NSBonjourServices in Info.plist (_bouldercam._tcp / _udp).
    static let serviceType = "bouldercam"

    let role: Role
    private let me = MCPeerID(displayName: UIDevice.current.name)
    private let session: MCSession
    private var advertiser: MCNearbyServiceAdvertiser?
    private var browser: MCNearbyServiceBrowser?
    private let queue = DispatchQueue(label: "bouldercam.link")
    private var running = false

    /// Name of the connected device, nil when nothing is connected (main thread).
    var onPeerChange: ((String?) -> Void)?
    /// A message from the other device (any thread).
    var onData: ((Data) -> Void)?

    init(role: Role) {
        self.role = role
        session = MCSession(peer: me, securityIdentity: nil, encryptionPreference: .required)
        super.init()
        session.delegate = self
    }

    func start() {
        queue.async {
            guard !self.running else { return }
            self.running = true
            switch self.role {
            case .camera:
                let a = MCNearbyServiceAdvertiser(peer: self.me, discoveryInfo: ["rolle": "kamera"],
                                                  serviceType: Self.serviceType)
                a.delegate = self
                a.startAdvertisingPeer()
                self.advertiser = a
            case .screen:
                let b = MCNearbyServiceBrowser(peer: self.me, serviceType: Self.serviceType)
                b.delegate = self
                b.startBrowsingForPeers()
                self.browser = b
            }
        }
    }

    func stop() {
        queue.async {
            guard self.running else { return }
            self.running = false
            self.advertiser?.stopAdvertisingPeer()
            self.advertiser = nil
            self.browser?.stopBrowsingForPeers()
            self.browser = nil
            self.session.disconnect()
        }
    }

    var isConnected: Bool { !session.connectedPeers.isEmpty }

    /// Sends to every connected device, in order and without losses.
    func send(_ data: Data) {
        let peers = session.connectedPeers
        guard !peers.isEmpty else { return }
        try? session.send(data, toPeers: peers, with: .reliable)
    }

    // MARK: Camera side: accept the screen's invitation

    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didReceiveInvitationFromPeer peerID: MCPeerID,
                    withContext context: Data?, invitationHandler: @escaping (Bool, MCSession?) -> Void) {
        invitationHandler(true, session)
    }

    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didNotStartAdvertisingPeer error: Error) {
        CameraEngine.diag("advertising failed: \(error)")
    }

    // MARK: Screen side: connect to the first camera found

    func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID,
                 withDiscoveryInfo info: [String: String]?) {
        guard info?["rolle"] == "kamera", session.connectedPeers.isEmpty else { return }
        browser.invitePeer(peerID, to: session, withContext: nil, timeout: 10)
    }

    func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {}

    func browser(_ browser: MCNearbyServiceBrowser, didNotStartBrowsingForPeers error: Error) {
        CameraEngine.diag("browsing failed: \(error)")
    }

    // MARK: Session

    func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        let name = session.connectedPeers.first?.displayName
        CameraEngine.diag("peer \(peerID.displayName) state \(state.rawValue)")
        DispatchQueue.main.async { self.onPeerChange?(name) }
        // The browser reports a camera only once; look again so a lost
        // connection comes back by itself.
        if state == .notConnected, role == .screen, session.connectedPeers.isEmpty {
            queue.async {
                guard self.running, let b = self.browser else { return }
                b.stopBrowsingForPeers()
                b.startBrowsingForPeers()
            }
        }
    }

    func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        onData?(data)
    }

    func session(_ session: MCSession, didReceive stream: InputStream, withName streamName: String,
                 fromPeer peerID: MCPeerID) {}
    func session(_ session: MCSession, didStartReceivingResourceWithName resourceName: String,
                 fromPeer peerID: MCPeerID, with progress: Progress) {}
    func session(_ session: MCSession, didFinishReceivingResourceWithName resourceName: String,
                 fromPeer peerID: MCPeerID, at localURL: URL?, withError error: Error?) {}
}

/// One compressed video frame as it travels from the camera to the screen.
///
/// Layout: "BCV1", flags (bit 0 keyframe, bit 1 front camera), rotation in
/// degrees (Int16), presentation time (Float64 seconds, camera clock), NAL
/// length size (UInt8), parameter-set count (UInt8, only on keyframes), each
/// parameter set as UInt16 length + bytes, then the frame's H.264 data.
struct RemoteFrame {
    var keyframe: Bool
    var front: Bool
    var degrees: Int
    var pts: Double
    var nalLength: Int
    var parameterSets: [Data]
    var payload: Data

    private static let magic = Data("BCV1".utf8)

    /// From an encoded camera frame.
    init?(sampleBuffer sb: CMSampleBuffer, front: Bool, degrees: Int) {
        guard let block = CMSampleBufferGetDataBuffer(sb),
              let fmt = CMSampleBufferGetFormatDescription(sb) else { return nil }
        let length = CMBlockBufferGetDataLength(block)
        var bytes = Data(count: length)
        let status = bytes.withUnsafeMutableBytes { raw in
            CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: length, destination: raw.baseAddress!)
        }
        guard status == kCMBlockBufferNoErr else { return nil }
        keyframe = sb.isKeyframe
        self.front = front
        self.degrees = degrees
        pts = sb.ptsSeconds
        payload = bytes
        parameterSets = []
        var count = 0
        var header: Int32 = 4
        _ = CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
            fmt, parameterSetIndex: 0, parameterSetPointerOut: nil, parameterSetSizeOut: nil,
            parameterSetCountOut: &count, nalUnitHeaderLengthOut: &header)
        nalLength = Int(header)
        if keyframe {
            for i in 0..<count {
                var ptr: UnsafePointer<UInt8>?
                var size = 0
                guard CMVideoFormatDescriptionGetH264ParameterSetAtIndex(
                    fmt, parameterSetIndex: i, parameterSetPointerOut: &ptr, parameterSetSizeOut: &size,
                    parameterSetCountOut: nil, nalUnitHeaderLengthOut: nil) == noErr,
                      let ptr else { return nil }
                parameterSets.append(Data(bytes: ptr, count: size))
            }
        }
    }

    func encoded() -> Data {
        var d = Self.magic
        d.append(UInt8((keyframe ? 1 : 0) | (front ? 2 : 0)))
        withUnsafeBytes(of: Int16(degrees).littleEndian) { d.append(contentsOf: $0) }
        withUnsafeBytes(of: pts.bitPattern.littleEndian) { d.append(contentsOf: $0) }
        d.append(UInt8(nalLength))
        d.append(UInt8(parameterSets.count))
        for p in parameterSets {
            withUnsafeBytes(of: UInt16(p.count).littleEndian) { d.append(contentsOf: $0) }
            d.append(p)
        }
        d.append(payload)
        return d
    }

    init?(data: Data) {
        let d = Data(data)                    // indices from 0
        var i = 0
        func take(_ n: Int) -> Data? {
            guard i + n <= d.count else { return nil }
            defer { i += n }
            return d.subdata(in: i..<(i + n))
        }
        func int<T: FixedWidthInteger>(_: T.Type) -> T? {
            guard let b = take(MemoryLayout<T>.size) else { return nil }
            return b.withUnsafeBytes { T(littleEndian: $0.loadUnaligned(as: T.self)) }
        }
        guard take(4) == Self.magic, let flags = int(UInt8.self), let deg = int(Int16.self),
              let bits = int(UInt64.self), let nal = int(UInt8.self), let n = int(UInt8.self) else { return nil }
        keyframe = flags & 1 != 0
        front = flags & 2 != 0
        degrees = Int(deg)
        pts = Double(bitPattern: bits)
        nalLength = Int(nal)
        parameterSets = []
        for _ in 0..<n {
            guard let len = int(UInt16.self), let p = take(Int(len)) else { return nil }
            parameterSets.append(p)
        }
        guard i < d.count else { return nil }
        payload = d.subdata(in: i..<d.count)
    }

    /// Format description from this keyframe's parameter sets.
    func formatDescription() -> CMVideoFormatDescription? {
        guard parameterSets.count >= 2 else { return nil }
        var pointers: [UnsafePointer<UInt8>] = []
        var sizes: [Int] = []
        let buffers = parameterSets.map { p -> UnsafeMutablePointer<UInt8> in
            let m = UnsafeMutablePointer<UInt8>.allocate(capacity: p.count)
            p.copyBytes(to: m, count: p.count)
            return m
        }
        defer { buffers.forEach { $0.deallocate() } }
        for (m, p) in zip(buffers, parameterSets) {
            pointers.append(UnsafePointer(m))
            sizes.append(p.count)
        }
        var fmt: CMVideoFormatDescription?
        let status = CMVideoFormatDescriptionCreateFromH264ParameterSets(
            allocator: kCFAllocatorDefault, parameterSetCount: pointers.count,
            parameterSetPointers: pointers, parameterSetSizes: sizes,
            nalUnitHeaderLength: Int32(nalLength), formatDescriptionOut: &fmt)
        return status == noErr ? fmt : nil
    }

    /// A sample buffer for this frame at time `t` (seconds, this device's host clock).
    func sampleBuffer(format: CMVideoFormatDescription, at t: Double) -> CMSampleBuffer? {
        var block: CMBlockBuffer?
        let n = payload.count
        guard CMBlockBufferCreateWithMemoryBlock(
            allocator: kCFAllocatorDefault, memoryBlock: nil, blockLength: n,
            blockAllocator: kCFAllocatorDefault, customBlockSource: nil, offsetToData: 0,
            dataLength: n, flags: 0, blockBufferOut: &block) == kCMBlockBufferNoErr,
              let block else { return nil }
        let copied = payload.withUnsafeBytes { raw in
            CMBlockBufferReplaceDataBytes(with: raw.baseAddress!, blockBuffer: block,
                                          offsetIntoDestination: 0, dataLength: n)
        }
        guard copied == kCMBlockBufferNoErr else { return nil }
        return Self.sample(block: block, format: format, at: t, keyframe: keyframe, displayNow: false)
    }

    /// A second sample buffer over the same data, shown at once (live picture).
    static func liveCopy(of sb: CMSampleBuffer) -> CMSampleBuffer? {
        guard let block = CMSampleBufferGetDataBuffer(sb),
              let fmt = CMSampleBufferGetFormatDescription(sb) else { return nil }
        return sample(block: block, format: fmt, at: sb.ptsSeconds, keyframe: sb.isKeyframe, displayNow: true)
    }

    private static func sample(block: CMBlockBuffer, format: CMVideoFormatDescription, at t: Double,
                               keyframe: Bool, displayNow: Bool) -> CMSampleBuffer? {
        var timing = CMSampleTimingInfo(duration: CMTime(value: 1, timescale: 30),
                                        presentationTimeStamp: CMTime(seconds: t, preferredTimescale: 90_000),
                                        decodeTimeStamp: .invalid)
        var size = CMBlockBufferGetDataLength(block)
        var out: CMSampleBuffer?
        guard CMSampleBufferCreateReady(
            allocator: kCFAllocatorDefault, dataBuffer: block, formatDescription: format,
            sampleCount: 1, sampleTimingEntryCount: 1, sampleTimingArray: &timing,
            sampleSizeEntryCount: 1, sampleSizeArray: &size, sampleBufferOut: &out) == noErr,
              let out,
              let arr = CMSampleBufferGetSampleAttachmentsArray(out, createIfNecessary: true),
              CFArrayGetCount(arr) > 0 else { return nil }
        let dict = unsafeBitCast(CFArrayGetValueAtIndex(arr, 0), to: CFMutableDictionary.self)
        if !keyframe {
            CFDictionarySetValue(dict,
                                 Unmanaged.passUnretained(kCMSampleAttachmentKey_NotSync).toOpaque(),
                                 Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
        }
        if displayNow {
            CFDictionarySetValue(dict,
                                 Unmanaged.passUnretained(kCMSampleAttachmentKey_DisplayImmediately).toOpaque(),
                                 Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
        }
        return out
    }
}
