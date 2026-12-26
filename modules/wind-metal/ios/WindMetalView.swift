import ExpoModulesCore
import Metal
import MetalKit
import QuartzCore
import UIKit
import simd

private struct WindVertex {
  var pos: SIMD2<Float>     // Normalized circle coords [-1..1] (y up in NDC)
  var normal: SIMD2<Float>  // Unit perpendicular normal in NDC space
  var meta: SIMD4<Float>    // x = along [0..1], y = side [-1..1], z = cycles, w = streakLen
  var color: SIMD4<Float>   // rgb + alpha weight
}

private struct WindUniforms {
  var timeSec: Float
  var halfWidthNdc: Float
  var masterCycleSec: Float
  var introRamp: Float
}

private struct SectorVec {
  let x: Float
  let y: Float // SVG-like +y south, converted to NDC +y north when emitting vertices
  let u: Float // km/h East (+x)
  let v: Float // km/h South (+y)
  let speed: Float
}

private let kWindMetalShaderSource = """
#include <metal_stdlib>
using namespace metal;

struct WindVertexIn {
  float2 pos;
  float2 normal;
  float4 meta;   // x=along, y=side, z=cycles, w=streakLen
  float4 color;  // rgb, w=unused
};

struct WindUniforms {
  float timeSec;
  float halfWidthNdc;
  float masterCycleSec;
  float introRamp;
};

struct WindFragIn {
  float4 position [[position]];
  float2 worldPos;
  float along;
  float side;
  float cycles;
  float streakLen;
  float3 color;
};

vertex WindFragIn wind_vertex(
  const device WindVertexIn* vertices [[buffer(0)]],
  constant WindUniforms& u [[buffer(1)]],
  uint vid [[vertex_id]]
) {
  WindVertexIn v = vertices[vid];
  float2 extruded = v.pos + v.normal * (v.meta.y * u.halfWidthNdc);
  WindFragIn out;
  out.position = float4(extruded, 0.0, 1.0);
  out.worldPos = v.pos;
  out.along = v.meta.x;
  out.side = v.meta.y;
  out.cycles = v.meta.z;
  out.streakLen = v.meta.w;
  out.color = v.color.rgb;
  return out;
}

fragment float4 wind_fragment(
  WindFragIn in [[stage_in]],
  constant WindUniforms& u [[buffer(1)]]
) {
  // Soft circular boundary feathering inside the RF circle
  float r = length(in.worldPos);
  float circleMask = 1.0 - smoothstep(0.92, 0.995, r);
  if (circleMask <= 0.001) {
    discard_fragment();
  }

  // Crisp anti-aliased cross-section across ribbon width (bold solid core, sharp 1px edge)
  float crossAlpha = 1.0 - smoothstep(0.68, 1.0, abs(in.side));
  if (crossAlpha <= 0.001) {
    discard_fragment();
  }

  // Smooth fade at streamline start/end so curves never pop harshly
  float endFade = smoothstep(0.0, 0.08, in.along) * smoothstep(1.0, 0.90, in.along);

  // Subtle background flow guide
  float guideAlpha = 0.20 * endFade;

  // Bold, vivid rounded-cap wind dash gliding continuously along the curve
  float phase = fract((u.timeSec / u.masterCycleSec) * in.cycles);
  float distBehind = fract(phase - in.along);

  float streakAlpha = 0.0;
  if (distBehind < in.streakLen) {
    float headCap = smoothstep(0.0, 0.035, distBehind);
    float tailCap = smoothstep(in.streakLen, max(0.035, in.streakLen - 0.08), distBehind);
    streakAlpha = headCap * tailCap * 0.96 * endFade;
  }

  float totalAlpha = clamp(max(guideAlpha, streakAlpha), 0.0, 0.98) * crossAlpha * circleMask * u.introRamp;
  if (totalAlpha <= 0.002) {
    discard_fragment();
  }

  // Keep vivid saturated wind colors with a subtle pop on the active moving dash
  float3 rgb = mix(in.color, float3(1.0, 1.0, 1.0), streakAlpha * 0.08);
  return float4(rgb, totalAlpha);
}
"""

public final class WindMetalView: ExpoView, MTKViewDelegate {
  private let mtkView: MTKView
  private var device: MTLDevice?
  private var commandQueue: MTLCommandQueue?
  private var pipelineState: MTLRenderPipelineState?
  private var vertexBuffer: MTLBuffer?
  private var vertexCount: Int = 0

  private var sectorData: [[String: Double]] = []
  private var maxWindKmh: Float = 36.0
  private var strokeScale: Float = 0.75
  private var lastRestartToken: Int = -1
  private var startTimeSec: CFTimeInterval = CACurrentMediaTime()
  private var isExternallyPaused: Bool = false
  private var meshDirty: Bool = true

  private static let masterCycleSec: Float = 22.0
  private static let streamlineCount: Int = 128
  private static let halfSteps: Int = 5 // 10 smooth segments per streamline
  private static let goldenAngle: Float = 2.3999632

  public required init(appContext: AppContext? = nil) {
    let mtlDevice = MTLCreateSystemDefaultDevice()
    let view = MTKView(frame: .zero, device: mtlDevice)
    self.mtkView = view
    self.device = mtlDevice

    super.init(appContext: appContext)

    isOpaque = false
    backgroundColor = .clear
    isUserInteractionEnabled = false

    view.frame = bounds
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.isOpaque = false
    view.backgroundColor = .clear
    view.layer.isOpaque = false
    view.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
    view.colorPixelFormat = .bgra8Unorm
    view.framebufferOnly = true
    view.preferredFramesPerSecond = 120
    view.enableSetNeedsDisplay = false
    view.isPaused = false
    view.delegate = self

    addSubview(view)
    setupMetalPipeline()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    mtkView.frame = bounds
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    updatePauseState()
  }

  func setSectors(_ sectors: [[String: Double]]) {
    sectorData = sectors
    meshDirty = true
  }

  func setMaxWindKmh(_ value: Double) {
    let clamped = Float(max(10.0, value))
    if abs(clamped - maxWindKmh) > 0.01 {
      maxWindKmh = clamped
      meshDirty = true
    }
  }

  func setStrokeScale(_ value: Double) {
    strokeScale = Float(max(0.25, min(1.5, value)))
  }

  func setRestartToken(_ token: Int) {
    if token != lastRestartToken {
      lastRestartToken = token
      startTimeSec = CACurrentMediaTime()
    }
  }

  func setPaused(_ paused: Bool) {
    isExternallyPaused = paused
    updatePauseState()
  }

  private func updatePauseState() {
    mtkView.isPaused = isExternallyPaused || window == nil
  }

  private func setupMetalPipeline() {
    guard let device = device else { return }
    commandQueue = device.makeCommandQueue()

    do {
      let library = try device.makeLibrary(source: kWindMetalShaderSource, options: nil)
      guard
        let vertexFn = library.makeFunction(name: "wind_vertex"),
        let fragmentFn = library.makeFunction(name: "wind_fragment")
      else {
        return
      }

      let desc = MTLRenderPipelineDescriptor()
      desc.vertexFunction = vertexFn
      desc.fragmentFunction = fragmentFn
      desc.colorAttachments[0].pixelFormat = mtkView.colorPixelFormat
      desc.colorAttachments[0].isBlendingEnabled = true
      desc.colorAttachments[0].rgbBlendOperation = .add
      desc.colorAttachments[0].alphaBlendOperation = .add
      desc.colorAttachments[0].sourceRGBBlendFactor = .sourceAlpha
      desc.colorAttachments[0].destinationRGBBlendFactor = .oneMinusSourceAlpha
      desc.colorAttachments[0].sourceAlphaBlendFactor = .one
      desc.colorAttachments[0].destinationAlphaBlendFactor = .oneMinusSourceAlpha

      pipelineState = try device.makeRenderPipelineState(descriptor: desc)
    } catch {
      pipelineState = nil
    }
  }

  // MARK: - Vector Field & Streamline Mesh Builder

  private func sampleVectorField(_ nx: Float, _ ny: Float, vectors: [SectorVec]) -> (u: Float, v: Float, dirMag: Float, speed: Float) {
    let eps: Float = 0.035
    var sumW: Float = 0
    var sumU: Float = 0
    var sumV: Float = 0
    var sumSpd: Float = 0

    for sv in vectors {
      let dx = nx - sv.x
      let dy = ny - sv.y
      let w = 1.0 / (dx * dx + dy * dy + eps)
      sumW += w
      sumU += w * sv.u
      sumV += w * sv.v
      sumSpd += w * sv.speed
    }

    let u = sumW > 0 ? sumU / sumW : 0
    let v = sumW > 0 ? sumV / sumW : -1
    let dirMag = hypot(u, v)
    let speed = sumW > 0 ? sumSpd / sumW : dirMag
    return (u, v, dirMag, speed)
  }

  private func windSpeedToRGB(_ speedKmh: Float) -> SIMD3<Float> {
    let limit = max(10, maxWindKmh)
    let purpleStart = max(48.0, limit * 1.4)
    let purpleFull = max(65.0, limit * 1.9)
    let purpleDeep = max(85.0, limit * 2.4)
    let stops: [(Float, SIMD3<Float>)] = [
      (0.0, SIMD3<Float>(48 / 255.0, 209 / 255.0, 88 / 255.0)),
      (limit * 0.50, SIMD3<Float>(48 / 255.0, 209 / 255.0, 88 / 255.0)),
      (limit * 0.75, SIMD3<Float>(255 / 255.0, 214 / 255.0, 10 / 255.0)),
      (limit * 0.90, SIMD3<Float>(255 / 255.0, 159 / 255.0, 10 / 255.0)),
      (limit * 1.00, SIMD3<Float>(255 / 255.0, 69 / 255.0, 58 / 255.0)),
      (purpleStart, SIMD3<Float>(255 / 255.0, 69 / 255.0, 58 / 255.0)),
      (purpleFull, SIMD3<Float>(191 / 255.0, 90 / 255.0, 242 / 255.0)),
      (purpleDeep, SIMD3<Float>(157 / 255.0, 78 / 255.0, 221 / 255.0)),
    ]
    let spd = max(0, speedKmh)
    for i in 0..<(stops.count - 1) {
      let a = stops[i]
      let b = stops[i + 1]
      if spd <= b.0 {
        let local = (spd - a.0) / max(0.0001, b.0 - a.0)
        return a.1 + (b.1 - a.1) * local
      }
    }
    return stops[stops.count - 1].1
  }

  private func rebuildMeshIfNeeded() {
    guard meshDirty, let device = device else { return }
    meshDirty = false

    let vectors: [SectorVec] = sectorData.compactMap { dict in
      guard
        let x = dict["x"],
        let y = dict["y"],
        let u = dict["u"],
        let v = dict["v"],
        let speed = dict["speed"]
      else { return nil }
      return SectorVec(
        x: Float(x),
        y: Float(y),
        u: Float(u),
        v: Float(v),
        speed: Float(speed)
      )
    }

    guard !vectors.isEmpty else {
      vertexBuffer = nil
      vertexCount = 0
      return
    }

    struct RawCurve {
      let pts: [SIMD2<Float>] // NDC coords: x right, y up
      let speed: Float
      let rgb: SIMD3<Float>
      let streakLen: Float
    }

    let stepNorm: Float = 0.036
    var curves: [RawCurve] = []
    curves.reserveCapacity(Self.streamlineCount)

    var minSpd: Float = .greatestFiniteMagnitude
    var maxSpd: Float = 0

    for i in 0..<Self.streamlineCount {
      let r = 0.88 * sqrt((Float(i) + 0.5) / Float(Self.streamlineCount))
      let theta = Float(i) * Self.goldenAngle
      let seedX = r * cos(theta)
      let seedY = r * sin(theta)

      let centerSample = sampleVectorField(seedX, seedY, vectors: vectors)

      // Backward RK2 midpoint integration
      var backPts: [SIMD2<Float>] = []
      var bx = seedX
      var by = seedY
      for _ in 0..<Self.halfSteps {
        let v1 = sampleVectorField(bx, by, vectors: vectors)
        if v1.dirMag < 0.05 { break }
        let mx = bx - (v1.u / v1.dirMag) * (stepNorm * 0.5)
        let my = by - (v1.v / v1.dirMag) * (stepNorm * 0.5)
        let v2 = sampleVectorField(mx, my, vectors: vectors)
        if v2.dirMag < 0.05 { break }
        bx -= (v2.u / v2.dirMag) * stepNorm
        by -= (v2.v / v2.dirMag) * stepNorm
        backPts.append(SIMD2<Float>(bx, -by))
      }
      backPts.reverse()

      // Forward RK2 midpoint integration
      var fwdPts: [SIMD2<Float>] = []
      var fx = seedX
      var fy = seedY
      for _ in 0..<Self.halfSteps {
        let v1 = sampleVectorField(fx, fy, vectors: vectors)
        if v1.dirMag < 0.05 { break }
        let mx = fx + (v1.u / v1.dirMag) * (stepNorm * 0.5)
        let my = fy + (v1.v / v1.dirMag) * (stepNorm * 0.5)
        let v2 = sampleVectorField(mx, my, vectors: vectors)
        if v2.dirMag < 0.05 { break }
        fx += (v2.u / v2.dirMag) * stepNorm
        fy += (v2.v / v2.dirMag) * stepNorm
        fwdPts.append(SIMD2<Float>(fx, -fy))
      }

      var pts: [SIMD2<Float>] = []
      pts.reserveCapacity(backPts.count + 1 + fwdPts.count)
      pts.append(contentsOf: backPts)
      pts.append(SIMD2<Float>(seedX, -seedY))
      pts.append(contentsOf: fwdPts)
      if pts.count < 3 { continue }

      let spd = centerSample.speed
      minSpd = min(minSpd, spd)
      maxSpd = max(maxSpd, spd)

      let speedRatio = min(1.0, spd / max(10.0, maxWindKmh))
      let streakLen: Float = 0.34 + speedRatio * 0.22
      curves.append(
        RawCurve(
          pts: pts,
          speed: spd,
          rgb: windSpeedToRGB(spd),
          streakLen: streakLen
        )
      )
    }

    let spread = max(0, maxSpd - minSpd)
    var vertices: [WindVertex] = []
    vertices.reserveCapacity(curves.count * (Self.halfSteps * 2) * 6)

    for curve in curves {
      // Uncapped continuous speed scaling: stronger winds always glide proportionally faster
      let absCycles = 1.8 + (curve.speed / 7.0)
      let relBoost: Float = spread >= 0.6 ? ((curve.speed - minSpd) / spread - 0.5) * 2.0 : 0
      let cycles = max(1.5, absCycles + relBoost)
      let col4 = SIMD4<Float>(curve.rgb.x, curve.rgb.y, curve.rgb.z, 1.0)
      let pts = curve.pts
      let segCount = pts.count - 1

      // Precompute smooth vertex normals along the curve
      var normals: [SIMD2<Float>] = []
      normals.reserveCapacity(pts.count)
      for j in 0..<pts.count {
        let pPrev = pts[max(0, j - 1)]
        let pNext = pts[min(pts.count - 1, j + 1)]
        let tangent = pNext - pPrev
        let len = max(0.0001, hypot(tangent.x, tangent.y))
        normals.append(SIMD2<Float>(-tangent.y / len, tangent.x / len))
      }

      for j in 0..<segCount {
        let t0 = Float(j) / Float(segCount)
        let t1 = Float(j + 1) / Float(segCount)

        let p0 = pts[j]
        let p1 = pts[j + 1]
        let n0 = normals[j]
        let n1 = normals[j + 1]

        let v0L = WindVertex(pos: p0, normal: n0, meta: SIMD4<Float>(t0, -1, cycles, curve.streakLen), color: col4)
        let v0R = WindVertex(pos: p0, normal: n0, meta: SIMD4<Float>(t0, 1, cycles, curve.streakLen), color: col4)
        let v1L = WindVertex(pos: p1, normal: n1, meta: SIMD4<Float>(t1, -1, cycles, curve.streakLen), color: col4)
        let v1R = WindVertex(pos: p1, normal: n1, meta: SIMD4<Float>(t1, 1, cycles, curve.streakLen), color: col4)

        vertices.append(v0L)
        vertices.append(v0R)
        vertices.append(v1L)

        vertices.append(v0R)
        vertices.append(v1R)
        vertices.append(v1L)
      }
    }

    vertexCount = vertices.count
    if vertexCount > 0 {
      vertexBuffer = device.makeBuffer(
        bytes: vertices,
        length: vertexCount * MemoryLayout<WindVertex>.stride,
        options: .storageModeShared
      )
    } else {
      vertexBuffer = nil
    }
  }

  // MARK: - MTKViewDelegate

  public func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

  public func draw(in view: MTKView) {
    rebuildMeshIfNeeded()

    guard
      let pipelineState = pipelineState,
      let commandQueue = commandQueue,
      let renderPassDesc = view.currentRenderPassDescriptor,
      let drawable = view.currentDrawable,
      let cmdBuffer = commandQueue.makeCommandBuffer(),
      let encoder = cmdBuffer.makeRenderCommandEncoder(descriptor: renderPassDesc)
    else {
      return
    }

    if let vertexBuffer = vertexBuffer, vertexCount > 0 {
      let elapsed = Float(max(0.0, CACurrentMediaTime() - startTimeSec))
      let introRamp = min(1.0, elapsed / 0.18)
      // Base ribbon half-width in NDC space scaled smoothly with zoom
      let halfWidthNdc: Float = 0.0115 * strokeScale

      var uniforms = WindUniforms(
        timeSec: elapsed,
        halfWidthNdc: halfWidthNdc,
        masterCycleSec: Self.masterCycleSec,
        introRamp: introRamp
      )

      encoder.setRenderPipelineState(pipelineState)
      encoder.setVertexBuffer(vertexBuffer, offset: 0, index: 0)
      encoder.setVertexBytes(&uniforms, length: MemoryLayout<WindUniforms>.stride, index: 1)
      encoder.setFragmentBytes(&uniforms, length: MemoryLayout<WindUniforms>.stride, index: 1)
      encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: vertexCount)
    }

    encoder.endEncoding()
    cmdBuffer.present(drawable)
    cmdBuffer.commit()
  }
}
