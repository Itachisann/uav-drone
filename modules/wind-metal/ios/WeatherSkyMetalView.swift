import ExpoModulesCore
import QuartzCore
import UIKit

/// Apple Weather-style native CoreAnimation sky & particle renderer (CAGradientLayer + CAEmitterLayer).
/// Runs entirely on iOS's out-of-process CoreAnimation Render Server at 120fps with ~0% CPU
/// and zero Liquid Glass ScrollView blur contention.
public final class WeatherSkyMetalView: ExpoView {
  private let skyGradient = CAGradientLayer()
  private let twilightGradient = CAGradientLayer()
  private let celestialLayer = CALayer()
  private let vignetteLayer = CAGradientLayer()
  private let lightningLayer = CALayer()

  private let starsEmitter = CAEmitterLayer()
  private let cloudsEmitter = CAEmitterLayer()
  private let fogEmitter = CAEmitterLayer()
  private let rainEmitter = CAEmitterLayer()
  private let snowEmitter = CAEmitterLayer()
  private let glassDropsEmitter = CAEmitterLayer()

  // Card-edge weather layers (active only when isCardEdge == true)
  private let cardWaterCapLayer = CAShapeLayer()
  private let cardWetRimLayer = CAGradientLayer()
  private let cardRainTopEmitter = CAEmitterLayer()
  private let cardSnowCapLayer = CAShapeLayer()

  // Per-card gradual, non-uniform accumulation simulation state
  private static let binCount = 24
  private var accumBins: [CGFloat] = Array(repeating: 0, count: WeatherSkyMetalView.binCount)
  private var binBias: [CGFloat] = []
  private var accumTimer: Timer?
  private var activeRunners: Int = 0
  private var lastAccumKind: String = ""

  private var targetKind: String = "clear"
  private var targetDayAmount: CGFloat = 0.0
  private var targetTwilightAmount: CGFloat = 0.0
  private var targetIntensity: CGFloat = 0.55
  private var isCardEdge: Bool = false
  private var isExternallyPaused: Bool = false
  private var hasLaidOutBounds: Bool = false

  // Cached procedural particle sprites (created once, shared across instances)
  private static let snowSprite: CGImage? = makeRadialSprite(size: 16, innerAlpha: 1.0, falloffPower: 1.8)
  private static let starSprite: CGImage? = makeRadialSprite(size: 8, innerAlpha: 1.0, falloffPower: 2.2)
  private static let cloudSprite: CGImage? = makeRadialSprite(size: 128, innerAlpha: 0.34, falloffPower: 2.1)
  private static let haloSprite: CGImage? = makeRadialSprite(size: 256, innerAlpha: 0.55, falloffPower: 2.6)
  private static let rainSprite: CGImage? = makeRainStreakSprite(width: 4, height: 52)
  private static let glassDropSprite: CGImage? = makeGlassDropSprite(size: 64)

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)

    isOpaque = false
    clipsToBounds = true
    isUserInteractionEnabled = false
    backgroundColor = .clear

    // Unique per-card non-uniform accumulation profile so no two cards look alike
    let phase1 = CGFloat.random(in: 0...(2 * .pi))
    let phase2 = CGFloat.random(in: 0...(2 * .pi))
    let tilt = CGFloat.random(in: -0.35...0.35)
    binBias = (0..<Self.binCount).map { i in
      let u = CGFloat(i) / CGFloat(Self.binCount - 1)
      let wave = 0.25 * sin(u * .pi * 2.2 + phase1) + 0.18 * sin(u * .pi * 4.7 + phase2)
      let jitter = CGFloat.random(in: -0.18...0.18)
      return max(0.35, min(1.55, 0.92 + wave + (u - 0.5) * tilt + jitter))
    }

    setupLayers()
    applyWeatherState(animated: false)
  }

  deinit {
    accumTimer?.invalidate()
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    let b = bounds
    guard b.width > 0, b.height > 0 else { return }

    CATransaction.begin()
    CATransaction.setDisableActions(true)

    skyGradient.frame = b
    twilightGradient.frame = b
    vignetteLayer.frame = b
    lightningLayer.frame = b

    let haloSize = min(b.width, b.height) * 0.85
    celestialLayer.frame = CGRect(
      x: b.width - haloSize * 0.62,
      y: -haloSize * 0.30,
      width: haloSize,
      height: haloSize
    )

    // Stars across upper 62% of sky
    starsEmitter.frame = b
    starsEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.30)
    starsEmitter.emitterSize = CGSize(width: b.width, height: b.height * 0.60)

    // Soft clouds drifting gently across upper 55%
    cloudsEmitter.frame = b
    cloudsEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.25)
    cloudsEmitter.emitterSize = CGSize(width: b.width * 1.3, height: b.height * 0.40)

    // Fog drifting across full viewport
    fogEmitter.frame = b
    fogEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.52)
    fogEmitter.emitterSize = CGSize(width: b.width * 1.3, height: b.height * 0.85)

    // Rain spawned along full top edge (+ horizontal overscan for gentle wind slant)
    rainEmitter.frame = b
    rainEmitter.emitterPosition = CGPoint(x: b.width * 0.55, y: -24)
    rainEmitter.emitterSize = CGSize(width: b.width * 1.35, height: 1)

    // Fine snow spawned along full top edge
    snowEmitter.frame = b
    snowEmitter.emitterPosition = CGPoint(x: b.width * 0.52, y: -14)
    snowEmitter.emitterSize = CGSize(width: b.width * 1.25, height: 1)

    // Realistic water droplets lingering & slowly trickling on the background glass (behind cards)
    glassDropsEmitter.frame = b
    glassDropsEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.45)
    glassDropsEmitter.emitterSize = CGSize(width: b.width * 0.96, height: b.height * 0.88)

    // Card-edge weather geometry (top rim)
    let cornerInset: CGFloat = min(20, b.width * 0.14)
    let topSpan = max(8, b.width - cornerInset * 2)

    cardWaterCapLayer.frame = b
    cardSnowCapLayer.frame = b
    cardWetRimLayer.frame = CGRect(x: cornerInset * 0.6, y: 0, width: max(8, b.width - cornerInset * 1.2), height: 1.6)

    cardRainTopEmitter.frame = b
    cardRainTopEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: 0.5)
    cardRainTopEmitter.emitterSize = CGSize(width: topSpan, height: 1.0)

    if isCardEdge {
      rebuildAccumulationPath(isSnow: targetKind == "snow")
    }

    // Pre-warm sky emitter timelines ONLY once real screen bounds are set so particles
    // immediately fill the entire viewport top-to-bottom without clumping at (0, 0).
    // Card-edge accumulation intentionally starts at 0 and builds up gradually!
    if !hasLaidOutBounds {
      hasLaidOutBounds = true
      let now = CACurrentMediaTime()
      starsEmitter.beginTime = now - 10.0
      cloudsEmitter.beginTime = now - 24.0
      fogEmitter.beginTime = now - 20.0
      rainEmitter.beginTime = now - 3.0
      snowEmitter.beginTime = now - 18.0
      glassDropsEmitter.beginTime = now - 12.0
    }

    CATransaction.commit()
  }

  public override func didMoveToWindow() {
    super.didMoveToWindow()
    updatePauseState()
  }

  func setKind(_ kind: String) {
    guard kind != targetKind else { return }
    targetKind = kind
    applyWeatherState(animated: true)
  }

  func setDayAmount(_ value: Double) {
    let clamped = CGFloat(max(0.0, min(1.0, value)))
    guard abs(clamped - targetDayAmount) > 0.005 else { return }
    targetDayAmount = clamped
    applyWeatherState(animated: true)
  }

  func setTwilightAmount(_ value: Double) {
    let clamped = CGFloat(max(0.0, min(1.0, value)))
    guard abs(clamped - targetTwilightAmount) > 0.005 else { return }
    targetTwilightAmount = clamped
    applyWeatherState(animated: true)
  }

  func setIntensity(_ value: Double) {
    let clamped = CGFloat(max(0.0, min(1.0, value)))
    guard abs(clamped - targetIntensity) > 0.01 else { return }
    targetIntensity = clamped
    applyWeatherState(animated: true)
  }

  func setCardEdge(_ enabled: Bool) {
    guard enabled != isCardEdge else { return }
    isCardEdge = enabled
    clipsToBounds = !enabled
    isOpaque = false
    backgroundColor = .clear
    applyWeatherState(animated: false)
    updateAccumulationTimer()
  }

  func setPaused(_ paused: Bool) {
    isExternallyPaused = paused
    updatePauseState()
  }

  private func updatePauseState() {
    let shouldPause = isExternallyPaused || window == nil
    let targetSpeed: Float = shouldPause ? 0.0 : 1.0
    if layer.speed != targetSpeed {
      layer.speed = targetSpeed
    }
    updateAccumulationTimer()
  }

  // MARK: - Gradual Non-Uniform Card-Edge Accumulation & Border Runoff

  private func resetAccumulation() {
    for i in 0..<Self.binCount {
      accumBins[i] = 0
    }
    cardWaterCapLayer.path = nil
    cardSnowCapLayer.path = nil
    cardWetRimLayer.opacity = 0
  }

  private func updateAccumulationTimer() {
    let activePrecip = (targetKind == "rain" || targetKind == "storm" || targetKind == "snow")
    let precipFamily = targetKind == "snow" ? "snow" : (activePrecip ? "rain" : "")

    if precipFamily != lastAccumKind {
      lastAccumKind = precipFamily
      resetAccumulation()
    }

    let shouldRun = isCardEdge && activePrecip && !isExternallyPaused && window != nil
    if shouldRun {
      if accumTimer == nil {
        let timer = Timer(timeInterval: 0.11, repeats: true) { [weak self] _ in
          self?.stepAccumulation()
        }
        RunLoop.main.add(timer, forMode: .common)
        accumTimer = timer
      }
    } else {
      accumTimer?.invalidate()
      accumTimer = nil
    }
  }

  private func stepAccumulation() {
    guard isCardEdge, bounds.width > 36, bounds.height > 28 else { return }
    let isSnow = (targetKind == "snow")
    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))

    // 1. Stochastic drop/flake hits landing at random spots along the top border
    let expectedHits = isSnow ? (0.24 + eff * 1.10) : (0.35 + eff * 1.45)
    let guaranteed = Int(expectedHits)
    let frac = expectedHits - CGFloat(guaranteed)
    let hits = guaranteed + (CGFloat.random(in: 0..<1) < frac ? 1 : 0)

    let maxHeight: CGFloat = isSnow ? (3.2 + eff * 4.4) : (1.8 + eff * 2.2)

    for _ in 0..<hits {
      let idx = Int.random(in: 1..<(Self.binCount - 1))
      let bias = binBias[idx]
      let deposit: CGFloat = isSnow
        ? (0.10 + CGFloat.random(in: 0...0.16)) * bias
        : (0.12 + CGFloat.random(in: 0...0.16)) * bias
      accumBins[idx] += deposit * 0.56
      accumBins[idx - 1] += deposit * 0.22
      accumBins[idx + 1] += deposit * 0.22
    }

    // 2. Gentle lateral migration (water flows slightly faster than snow settles)
    let spread: CGFloat = isSnow ? 0.025 : 0.09
    var next = accumBins
    for i in 1..<(Self.binCount - 1) {
      let avg = (accumBins[i - 1] + accumBins[i + 1]) * 0.5
      next[i] = accumBins[i] + (avg - accumBins[i]) * spread
      // Excess above local max migrates toward the nearer card edge
      if next[i] > maxHeight {
        let excess = next[i] - maxHeight
        next[i] = maxHeight
        if i < Self.binCount / 2 {
          next[max(1, i - 1)] += excess * 0.75
        } else {
          next[min(Self.binCount - 2, i + 1)] += excess * 0.75
        }
      }
    }
    next[0] = 0
    next[Self.binCount - 1] = 0
    accumBins = next

    // 3. When water/snow near the left or right corner gets heavy enough, release a real
    //    drop/puff that hugs the exact rounded corner and runs down the outer side border!
    let leftLoad = (accumBins[1] + accumBins[2] + accumBins[3]) / 3.0
    let rightLoad = (accumBins[Self.binCount - 2] + accumBins[Self.binCount - 3] + accumBins[Self.binCount - 4]) / 3.0
    let releaseThreshold: CGFloat = isSnow ? (2.1 + CGFloat.random(in: 0...1.2)) : (1.15 + CGFloat.random(in: 0...0.65))

    if activeRunners < 4 && leftLoad > releaseThreshold && CGFloat.random(in: 0..<1) < (0.16 + eff * 0.30) {
      accumBins[1] *= 0.62
      accumBins[2] *= 0.68
      accumBins[3] *= 0.78
      spawnBorderRunner(isLeft: true, isSnow: isSnow, intensity: eff)
    }
    if activeRunners < 4 && rightLoad > releaseThreshold && CGFloat.random(in: 0..<1) < (0.16 + eff * 0.30) {
      accumBins[Self.binCount - 2] *= 0.62
      accumBins[Self.binCount - 3] *= 0.68
      accumBins[Self.binCount - 4] *= 0.78
      spawnBorderRunner(isLeft: false, isSnow: isSnow, intensity: eff)
    }

    // 4. Gradually ramp wet-rim sheen as water accumulates (never instant on open!)
    if !isSnow {
      let meanWater = accumBins.reduce(0, +) / CGFloat(Self.binCount)
      let wetness = min(1.0, meanWater / 1.4)
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      cardWetRimLayer.opacity = Float(wetness * (0.45 + eff * 0.50))
      CATransaction.commit()
    }

    rebuildAccumulationPath(isSnow: isSnow)
  }

  private func rebuildAccumulationPath(isSnow: Bool) {
    let w = bounds.width
    guard w > 36 else {
      cardWaterCapLayer.path = nil
      cardSnowCapLayer.path = nil
      return
    }
    let maxVal = accumBins.max() ?? 0
    if maxVal < 0.08 {
      cardWaterCapLayer.path = nil
      cardSnowCapLayer.path = nil
      return
    }

    let inset: CGFloat = min(15, w * 0.11)
    let leftX = inset
    let rightX = w - inset
    let span = rightX - leftX

    var pts: [CGPoint] = []
    pts.reserveCapacity(Self.binCount)
    for i in 0..<Self.binCount {
      let u = CGFloat(i) / CGFloat(Self.binCount - 1)
      let x = leftX + u * span
      // Smoothly taper height to 0 right at the rounded corner transitions
      let edgeTaper = min(1.0, min(u, 1.0 - u) * 7.0)
      let h = accumBins[i] * edgeTaper
      pts.append(CGPoint(x: x, y: -h))
    }

    let path = UIBezierPath()
    path.move(to: CGPoint(x: leftX, y: 0.8))
    path.addLine(to: pts[0])
    for i in 1..<(pts.count - 1) {
      let mid = CGPoint(
        x: (pts[i].x + pts[i + 1].x) * 0.5,
        y: (pts[i].y + pts[i + 1].y) * 0.5
      )
      path.addQuadCurve(to: mid, controlPoint: pts[i])
    }
    path.addLine(to: CGPoint(x: rightX, y: 0.8))
    // Subtle underside hugging the top border (never protruding down into card content)
    path.addLine(to: CGPoint(x: leftX, y: 0.8))
    path.close()

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    if isSnow {
      cardSnowCapLayer.path = path.cgPath
      cardWaterCapLayer.path = nil
    } else {
      cardWaterCapLayer.path = path.cgPath
      cardSnowCapLayer.path = nil
    }
    CATransaction.commit()
  }

  /// Spawns a single realistic water drop or snow puff that slides from the top edge,
  /// hugs the exact rounded corner arc (RADIUS.lg = 20pt), and runs down the outer
  /// left or right vertical border of the card — entirely on CoreAnimation's Render Server.
  private func spawnBorderRunner(isLeft: Bool, isSnow: Bool, intensity: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 44 else { return }

    let r: CGFloat = min(20.0, min(w, h) * 0.44)
    let dropSize: CGFloat = isSnow
      ? CGFloat.random(in: 5.0...8.5)
      : CGFloat.random(in: 7.5...12.0)

    let dropLayer = CALayer()
    dropLayer.contents = isSnow ? Self.snowSprite : Self.glassDropSprite
    dropLayer.bounds = CGRect(x: 0, y: 0, width: dropSize, height: dropSize)
    dropLayer.opacity = 0
    layer.addSublayer(dropLayer)
    activeRunners += 1

    // Exact path hugging the outer rounded border (never crossing over card content)
    let startOffset = CGFloat.random(in: 3.0...min(24.0, w * 0.16))
    let maxTravel = max(24.0, h - r * 1.4)
    let travelY = r + maxTravel * CGFloat.random(in: 0.45...1.0)

    let path = UIBezierPath()
    if isLeft {
      path.move(to: CGPoint(x: r + startOffset, y: -0.5))
      path.addLine(to: CGPoint(x: r, y: -0.5))
      path.addArc(
        withCenter: CGPoint(x: r, y: r),
        radius: r + 0.5,
        startAngle: -.pi * 0.5,
        endAngle: .pi,
        clockwise: false
      )
      path.addLine(to: CGPoint(x: -0.5, y: travelY))
    } else {
      path.move(to: CGPoint(x: w - r - startOffset, y: -0.5))
      path.addLine(to: CGPoint(x: w - r, y: -0.5))
      path.addArc(
        withCenter: CGPoint(x: w - r, y: r),
        radius: r + 0.5,
        startAngle: -.pi * 0.5,
        endAngle: 0,
        clockwise: true
      )
      path.addLine(to: CGPoint(x: w + 0.5, y: travelY))
    }

    let duration: CFTimeInterval = isSnow
      ? Double.random(in: 2.4...3.8)
      : Double.random(in: 1.7...3.0) * Double(1.15 - intensity * 0.25)

    let posAnim = CAKeyframeAnimation(keyPath: "position")
    posAnim.path = path.cgPath
    posAnim.duration = duration
    posAnim.calculationMode = .paced
    posAnim.timingFunction = CAMediaTimingFunction(name: .easeIn)
    posAnim.fillMode = .forwards
    posAnim.isRemovedOnCompletion = false

    let alphaAnim = CAKeyframeAnimation(keyPath: "opacity")
    alphaAnim.values = [0.0, 0.92, 0.88, 0.0]
    alphaAnim.keyTimes = [0.0, 0.10, 0.78, 1.0]
    alphaAnim.duration = duration
    alphaAnim.fillMode = .forwards
    alphaAnim.isRemovedOnCompletion = false

    dropLayer.add(posAnim, forKey: "borderRun")
    dropLayer.add(alphaAnim, forKey: "borderFade")

    DispatchQueue.main.asyncAfter(deadline: .now() + duration + 0.08) { [weak self, weak dropLayer] in
      dropLayer?.removeFromSuperlayer()
      if let self = self, self.activeRunners > 0 {
        self.activeRunners -= 1
      }
    }
  }

  // MARK: - Layer Setup

  private func setupLayers() {
    // 1. Base sky gradient
    skyGradient.locations = [0.0, 0.48, 1.0]
    skyGradient.startPoint = CGPoint(x: 0.5, y: 0.0)
    skyGradient.endPoint = CGPoint(x: 0.5, y: 1.0)
    layer.addSublayer(skyGradient)

    // 2. Twilight golden/amber horizon band
    twilightGradient.colors = [
      UIColor.clear.cgColor,
      UIColor(red: 0.96, green: 0.45, blue: 0.28, alpha: 0.55).cgColor,
      UIColor(red: 1.00, green: 0.68, blue: 0.34, alpha: 0.65).cgColor,
      UIColor.clear.cgColor,
    ]
    twilightGradient.locations = [0.18, 0.48, 0.66, 0.95]
    twilightGradient.startPoint = CGPoint(x: 0.5, y: 0.0)
    twilightGradient.endPoint = CGPoint(x: 0.5, y: 1.0)
    twilightGradient.opacity = 0
    layer.addSublayer(twilightGradient)

    // 3. Celestial glow (Sun / Moon)
    celestialLayer.contents = Self.haloSprite
    celestialLayer.contentsGravity = .resizeAspect
    celestialLayer.opacity = 0
    layer.addSublayer(celestialLayer)

    // 4. Twinkling starfield emitter
    starsEmitter.emitterShape = .rectangle
    starsEmitter.emitterMode = .surface
    starsEmitter.renderMode = .unordered
    starsEmitter.birthRate = 0
    let starCell = CAEmitterCell()
    starCell.contents = Self.starSprite
    starCell.birthRate = 10
    starCell.lifetime = 8.0
    starCell.lifetimeRange = 4.0
    starCell.velocity = 0
    starCell.scale = 0.28
    starCell.scaleRange = 0.22
    starCell.alphaRange = 0.45
    starCell.alphaSpeed = -0.10
    starCell.color = UIColor(red: 0.94, green: 0.97, blue: 1.0, alpha: 0.9).cgColor
    starsEmitter.emitterCells = [starCell]
    layer.addSublayer(starsEmitter)

    // 5. Soft drifting clouds emitter
    cloudsEmitter.emitterShape = .rectangle
    cloudsEmitter.emitterMode = .surface
    cloudsEmitter.renderMode = .unordered
    cloudsEmitter.birthRate = 0
    let cloudFar = CAEmitterCell()
    cloudFar.contents = Self.cloudSprite
    cloudFar.birthRate = 0.32
    cloudFar.lifetime = 34.0
    cloudFar.lifetimeRange = 10.0
    cloudFar.velocity = 8.0
    cloudFar.velocityRange = 4.0
    cloudFar.emissionLongitude = .pi * 0.5
    cloudFar.scale = 2.4
    cloudFar.scaleRange = 1.1
    cloudFar.alphaRange = 0.14
    cloudFar.alphaSpeed = -0.008
    cloudFar.color = UIColor(white: 1.0, alpha: 0.42).cgColor
    cloudsEmitter.emitterCells = [cloudFar]
    layer.addSublayer(cloudsEmitter)

    // 6. Soft drifting fog emitter
    fogEmitter.emitterShape = .rectangle
    fogEmitter.emitterMode = .surface
    fogEmitter.renderMode = .unordered
    fogEmitter.birthRate = 0
    let fogCell = CAEmitterCell()
    fogCell.contents = Self.cloudSprite
    fogCell.birthRate = 0.45
    fogCell.lifetime = 26.0
    fogCell.velocity = 6.0
    fogCell.velocityRange = 3.0
    fogCell.emissionLongitude = .pi * 0.5
    fogCell.scale = 3.2
    fogCell.scaleRange = 1.2
    fogCell.alphaSpeed = -0.012
    fogCell.color = UIColor(red: 0.80, green: 0.86, blue: 0.92, alpha: 0.36).cgColor
    fogEmitter.emitterCells = [fogCell]
    layer.addSublayer(fogEmitter)

    // 7. Storm lightning overlay (pure CoreAnimation keyframe flash)
    lightningLayer.backgroundColor = UIColor(red: 0.82, green: 0.90, blue: 1.0, alpha: 1.0).cgColor
    lightningLayer.opacity = 0
    layer.addSublayer(lightningLayer)

    // 8. 3-plane Apple Weather-style fine rain emitter (falls full screen height)
    rainEmitter.emitterShape = .line
    rainEmitter.emitterMode = .outline
    rainEmitter.renderMode = .unordered
    rainEmitter.birthRate = 0
    rainEmitter.emitterCells = [
      makeRainCell(birthRate: 36, velocity: 540, scale: 0.45, alpha: 0.24, slantRad: 0.09),
      makeRainCell(birthRate: 28, velocity: 760, scale: 0.72, alpha: 0.42, slantRad: 0.10),
      makeRainCell(birthRate: 18, velocity: 980, scale: 0.95, alpha: 0.60, slantRad: 0.11),
    ]
    layer.addSublayer(rainEmitter)

    // 9. 3-plane Apple Weather-style fine, delicate snow emitter (falls full screen height)
    snowEmitter.emitterShape = .line
    snowEmitter.emitterMode = .outline
    snowEmitter.renderMode = .unordered
    snowEmitter.birthRate = 0
    snowEmitter.emitterCells = [
      makeSnowCell(birthRate: 16, velocity: 46, scale: 0.15, alpha: 0.42, slantRad: 0.06),
      makeSnowCell(birthRate: 12, velocity: 68, scale: 0.24, alpha: 0.70, slantRad: 0.08),
      makeSnowCell(birthRate: 8,  velocity: 92, scale: 0.34, alpha: 0.88, slantRad: 0.10),
    ]
    layer.addSublayer(snowEmitter)

    // 10. Subtle bottom vignette for crisp tab bar legibility
    vignetteLayer.colors = [
      UIColor.clear.cgColor,
      UIColor(red: 0.01, green: 0.02, blue: 0.05, alpha: 0.22).cgColor,
    ]
    vignetteLayer.locations = [0.74, 1.0]
    vignetteLayer.startPoint = CGPoint(x: 0.5, y: 0.0)
    vignetteLayer.endPoint = CGPoint(x: 0.5, y: 1.0)
    layer.addSublayer(vignetteLayer)

    // 11. Long-lasting realistic background glass raindrops (behind cards during rain/storm)
    glassDropsEmitter.emitterShape = .rectangle
    glassDropsEmitter.emitterMode = .surface
    glassDropsEmitter.renderMode = .unordered
    glassDropsEmitter.birthRate = 0

    let staticDrop = CAEmitterCell()
    staticDrop.contents = Self.glassDropSprite
    staticDrop.birthRate = 1.4
    staticDrop.lifetime = 16.0
    staticDrop.lifetimeRange = 5.0
    staticDrop.velocity = 0
    staticDrop.scale = 0.24
    staticDrop.scaleRange = 0.13
    staticDrop.scaleSpeed = 0.003
    staticDrop.alphaRange = 0.16
    staticDrop.alphaSpeed = -0.042
    staticDrop.color = UIColor(white: 1.0, alpha: 0.74).cgColor

    let slidingDrop = CAEmitterCell()
    slidingDrop.contents = Self.glassDropSprite
    slidingDrop.birthRate = 0.55
    slidingDrop.lifetime = 9.5
    slidingDrop.lifetimeRange = 2.5
    slidingDrop.velocity = 2.5
    slidingDrop.velocityRange = 2.0
    slidingDrop.xAcceleration = 0
    slidingDrop.yAcceleration = 14.0
    slidingDrop.emissionLongitude = .pi
    slidingDrop.emissionRange = 0.04
    slidingDrop.scale = 0.34
    slidingDrop.scaleRange = 0.10
    slidingDrop.alphaRange = 0.14
    slidingDrop.alphaSpeed = -0.068
    slidingDrop.color = UIColor(white: 1.0, alpha: 0.80).cgColor

    glassDropsEmitter.emitterCells = [staticDrop, slidingDrop]
    layer.addSublayer(glassDropsEmitter)

    // 12. Card-edge weather layers (active ONLY when isCardEdge == true)
    // Glossy translucent water meniscus pooling along the top border during rain/storm
    cardWaterCapLayer.fillColor = UIColor(red: 0.78, green: 0.91, blue: 1.0, alpha: 0.34).cgColor
    cardWaterCapLayer.strokeColor = UIColor(red: 0.94, green: 0.98, blue: 1.0, alpha: 0.56).cgColor
    cardWaterCapLayer.lineWidth = 0.75
    cardWaterCapLayer.shadowColor = UIColor(red: 0.04, green: 0.12, blue: 0.24, alpha: 0.38).cgColor
    cardWaterCapLayer.shadowOffset = CGSize(width: 0, height: 1.2)
    cardWaterCapLayer.shadowRadius = 2.0
    cardWaterCapLayer.shadowOpacity = 1.0
    cardWaterCapLayer.opacity = 0
    cardWaterCapLayer.isHidden = true
    layer.addSublayer(cardWaterCapLayer)

    cardWetRimLayer.colors = [
      UIColor.clear.cgColor,
      UIColor(red: 0.84, green: 0.94, blue: 1.0, alpha: 0.52).cgColor,
      UIColor(red: 0.95, green: 0.99, blue: 1.0, alpha: 0.70).cgColor,
      UIColor(red: 0.84, green: 0.94, blue: 1.0, alpha: 0.52).cgColor,
      UIColor.clear.cgColor,
    ]
    cardWetRimLayer.locations = [0.0, 0.12, 0.50, 0.88, 1.0]
    cardWetRimLayer.startPoint = CGPoint(x: 0.0, y: 0.5)
    cardWetRimLayer.endPoint = CGPoint(x: 1.0, y: 0.5)
    cardWetRimLayer.opacity = 0
    cardWetRimLayer.isHidden = true
    layer.addSublayer(cardWetRimLayer)

    // Top-rim rain impacts: delicate micro-splashes bouncing upward off the top border
    cardRainTopEmitter.emitterShape = .line
    cardRainTopEmitter.emitterMode = .outline
    cardRainTopEmitter.renderMode = .unordered
    cardRainTopEmitter.birthRate = 0
    cardRainTopEmitter.isHidden = true

    let splashCell = CAEmitterCell()
    splashCell.contents = Self.snowSprite
    splashCell.birthRate = 6.5
    splashCell.lifetime = 0.34
    splashCell.lifetimeRange = 0.10
    splashCell.velocity = 36.0
    splashCell.velocityRange = 18.0
    splashCell.yAcceleration = 220.0
    splashCell.emissionLongitude = 0.0 // Upward bounce off the top border
    splashCell.emissionRange = .pi * 0.62
    splashCell.scale = 0.13
    splashCell.scaleRange = 0.06
    splashCell.alphaSpeed = -2.6
    splashCell.color = UIColor(red: 0.88, green: 0.95, blue: 1.0, alpha: 0.72).cgColor

    cardRainTopEmitter.emitterCells = [splashCell]
    layer.addSublayer(cardRainTopEmitter)

    // Organic accumulated snow pillow resting along the top border of the card
    cardSnowCapLayer.fillColor = UIColor(red: 0.95, green: 0.98, blue: 1.0, alpha: 0.92).cgColor
    cardSnowCapLayer.shadowColor = UIColor(red: 0.08, green: 0.16, blue: 0.28, alpha: 0.48).cgColor
    cardSnowCapLayer.shadowOffset = CGSize(width: 0, height: 1.5)
    cardSnowCapLayer.shadowRadius = 2.6
    cardSnowCapLayer.shadowOpacity = 1.0
    cardSnowCapLayer.opacity = 0
    cardSnowCapLayer.isHidden = true
    layer.addSublayer(cardSnowCapLayer)
  }

  private func makeRainCell(
    birthRate: Float,
    velocity: CGFloat,
    scale: CGFloat,
    alpha: CGFloat,
    slantRad: CGFloat
  ) -> CAEmitterCell {
    let cell = CAEmitterCell()
    cell.contents = Self.rainSprite
    cell.birthRate = birthRate
    cell.lifetime = 2.6
    cell.velocity = velocity
    cell.velocityRange = velocity * 0.15
    cell.xAcceleration = 0
    cell.yAcceleration = 260
    // On iOS CAEmitterLayer, 0 = up (-y), .pi/2 = right (+x), .pi = down (+y).
    cell.emissionLongitude = .pi + slantRad
    cell.scale = scale
    cell.scaleRange = scale * 0.15
    cell.color = UIColor(red: 0.84, green: 0.92, blue: 1.0, alpha: alpha).cgColor
    return cell
  }

  private func makeSnowCell(
    birthRate: Float,
    velocity: CGFloat,
    scale: CGFloat,
    alpha: CGFloat,
    slantRad: CGFloat
  ) -> CAEmitterCell {
    let cell = CAEmitterCell()
    cell.contents = Self.snowSprite
    cell.birthRate = birthRate
    cell.lifetime = 24.0
    cell.lifetimeRange = 4.0
    cell.velocity = velocity
    cell.velocityRange = velocity * 0.22
    cell.xAcceleration = 0
    cell.yAcceleration = 3.0
    // On iOS CAEmitterLayer, .pi = straight down (+y); +slantRad adds a subtle natural breeze.
    cell.emissionLongitude = .pi + slantRad
    cell.emissionRange = 0.24
    cell.scale = scale
    cell.scaleRange = scale * 0.25
    cell.alphaRange = 0.18
    cell.color = UIColor(red: 0.95, green: 0.98, blue: 1.0, alpha: alpha).cgColor
    return cell
  }

  // MARK: - Weather State Application

  private func palette(for kind: String, day: CGFloat) -> [CGColor] {
    func mixC(_ n: (CGFloat, CGFloat, CGFloat), _ d: (CGFloat, CGFloat, CGFloat)) -> CGColor {
      let t = max(0, min(1, day))
      return UIColor(
        red: (n.0 + (d.0 - n.0) * t) / 255.0,
        green: (n.1 + (d.1 - n.1) * t) / 255.0,
        blue: (n.2 + (d.2 - n.2) * t) / 255.0,
        alpha: 1.0
      ).cgColor
    }

    switch kind {
    case "partlyCloudy":
      return [mixC((8, 14, 27), (24, 70, 122)), mixC((20, 32, 56), (46, 94, 145)), mixC((34, 50, 78), (77, 122, 168))]
    case "cloudy":
      return [mixC((10, 17, 29), (36, 53, 71)), mixC((23, 34, 51), (57, 77, 99)), mixC((35, 49, 69), (80, 102, 125))]
    case "fog":
      return [mixC((20, 27, 34), (53, 66, 77)), mixC((35, 45, 56), (74, 89, 102)), mixC((50, 63, 75), (97, 113, 126))]
    case "rain":
      return [mixC((9, 17, 29), (22, 35, 51)), mixC((20, 34, 52), (37, 55, 76)), mixC((31, 49, 71), (52, 73, 96))]
    case "snow":
      return [mixC((14, 23, 36), (38, 56, 75)), mixC((28, 43, 62), (62, 84, 107)), mixC((42, 62, 84), (88, 112, 135))]
    case "storm":
      return [mixC((6, 8, 15), (14, 19, 33)), mixC((17, 22, 38), (27, 34, 54)), mixC((27, 33, 54), (40, 47, 71))]
    default: // clear
      return [mixC((5, 9, 20), (14, 67, 135)), mixC((13, 25, 54), (30, 97, 176)), mixC((24, 44, 84), (60, 129, 201))]
    }
  }

  private func applyWeatherState(animated: Bool) {
    CATransaction.begin()
    CATransaction.setDisableActions(!animated)
    CATransaction.setAnimationDuration(0.32)

    let hideSky = isCardEdge
    skyGradient.isHidden = hideSky
    twilightGradient.isHidden = hideSky
    celestialLayer.isHidden = hideSky
    starsEmitter.isHidden = hideSky
    cloudsEmitter.isHidden = hideSky
    fogEmitter.isHidden = hideSky
    lightningLayer.isHidden = hideSky
    rainEmitter.isHidden = hideSky
    snowEmitter.isHidden = hideSky
    vignetteLayer.isHidden = hideSky
    glassDropsEmitter.isHidden = hideSky

    let hideCard = !isCardEdge
    cardWaterCapLayer.isHidden = hideCard
    cardWetRimLayer.isHidden = hideCard
    cardRainTopEmitter.isHidden = hideCard
    cardSnowCapLayer.isHidden = hideCard

    let t = max(0.0, min(1.0, targetIntensity))

    if isCardEdge {
      starsEmitter.birthRate = 0
      cloudsEmitter.birthRate = 0
      fogEmitter.birthRate = 0
      rainEmitter.birthRate = 0
      snowEmitter.birthRate = 0
      glassDropsEmitter.birthRate = 0

      let isRain = (targetKind == "rain" || targetKind == "storm")
      let isSnow = (targetKind == "snow")
      let effRain = min(1.0, t + (targetKind == "storm" ? 0.25 : 0.0))

      // Cap layer opacity is ready, while path itself starts empty (0) and grows drop by drop!
      cardWaterCapLayer.opacity = isRain ? 1.0 : 0.0
      cardRainTopEmitter.birthRate = isRain ? Float(0.25 + effRain * 1.40) : 0.0
      cardSnowCapLayer.opacity = isSnow ? 1.0 : 0.0
      if !isRain {
        cardWetRimLayer.opacity = 0
      }

      CATransaction.commit()
      lightningLayer.removeAnimation(forKey: "stormFlash")
      lightningLayer.opacity = 0
      updateAccumulationTimer()
      return
    }

    cardRainTopEmitter.birthRate = 0
    cardWaterCapLayer.opacity = 0
    cardWetRimLayer.opacity = 0
    cardSnowCapLayer.opacity = 0

    skyGradient.colors = palette(for: targetKind, day: targetDayAmount)
    twilightGradient.opacity = Float(targetTwilightAmount * 0.75)

    let isClearish = (targetKind == "clear" || targetKind == "partlyCloudy")
    let isNight = targetDayAmount < 0.55

    // Sun / Moon glow
    celestialLayer.opacity = isClearish ? (targetKind == "clear" ? 0.85 : 0.45) : 0.0

    // Stars at night when clear or partly cloudy
    starsEmitter.birthRate = (isClearish && isNight) ? Float(max(0.0, 1.0 - targetDayAmount * 1.6)) : 0.0

    // Clouds
    switch targetKind {
    case "partlyCloudy": cloudsEmitter.birthRate = 0.7
    case "cloudy":       cloudsEmitter.birthRate = 1.4
    case "rain":         cloudsEmitter.birthRate = Float(1.1 + t * 0.65)
    case "snow":         cloudsEmitter.birthRate = Float(0.95 + t * 0.55)
    case "storm":        cloudsEmitter.birthRate = 1.85
    default:             cloudsEmitter.birthRate = 0.0
    }

    // Fog
    fogEmitter.birthRate = targetKind == "fog" ? 1.4 : 0.0

    // Rain & Storm + long-lasting background glass raindrops (behind cards), scaled dynamically by mm/h
    if targetKind == "storm" || targetKind == "rain" {
      let effRain = min(1.0, t + (targetKind == "storm" ? 0.25 : 0.0))
      rainEmitter.birthRate = Float(0.20 + effRain * 1.65)
      rainEmitter.velocity = Float(0.76 + effRain * 0.46)
      rainEmitter.scale = Float(0.82 + effRain * 0.28)

      glassDropsEmitter.birthRate = Float(0.28 + effRain * 1.45)
      glassDropsEmitter.scale = Float(0.84 + effRain * 0.26)
    } else {
      rainEmitter.birthRate = 0.0
      glassDropsEmitter.birthRate = 0.0
    }

    // Fine Snow scaled dynamically by snowfall intensity (flurries -> heavy snow)
    if targetKind == "snow" {
      snowEmitter.birthRate = Float(0.22 + t * 1.68)
      snowEmitter.velocity = Float(0.74 + t * 0.46)
      snowEmitter.scale = Float(0.80 + t * 0.34)
    } else {
      snowEmitter.birthRate = 0.0
    }

    CATransaction.commit()

    // Storm lightning keyframe animation (pure render-server animation, 0% CPU)
    if targetKind == "storm" {
      if lightningLayer.animation(forKey: "stormFlash") == nil {
        let anim = CAKeyframeAnimation(keyPath: "opacity")
        anim.values = [0.0, 0.0, 0.42, 0.05, 0.28, 0.0, 0.0]
        anim.keyTimes = [0.0, 0.82, 0.84, 0.86, 0.885, 0.92, 1.0]
        anim.duration = 7.4
        anim.repeatCount = .infinity
        anim.isRemovedOnCompletion = false
        lightningLayer.add(anim, forKey: "stormFlash")
      }
    } else {
      lightningLayer.removeAnimation(forKey: "stormFlash")
      lightningLayer.opacity = 0
    }
  }

  // MARK: - Procedural Offscreen Particle Sprites

  private static func makeRadialSprite(size: Int, innerAlpha: CGFloat, falloffPower: CGFloat) -> CGImage? {
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
      data: nil,
      width: size,
      height: size,
      bitsPerComponent: 8,
      bytesPerRow: size * 4,
      space: colorSpace,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    let steps = 8
    var colors: [CGColor] = []
    var locations: [CGFloat] = []
    for i in 0...steps {
      let t = CGFloat(i) / CGFloat(steps)
      let a = innerAlpha * pow(max(0, 1.0 - t), falloffPower)
      colors.append(UIColor(white: 1.0, alpha: a).cgColor)
      locations.append(t)
    }

    guard let grad = CGGradient(
      colorsSpace: colorSpace,
      colors: colors as CFArray,
      locations: locations
    ) else { return nil }

    let center = CGPoint(x: CGFloat(size) * 0.5, y: CGFloat(size) * 0.5)
    ctx.drawRadialGradient(
      grad,
      startCenter: center,
      startRadius: 0,
      endCenter: center,
      endRadius: CGFloat(size) * 0.5,
      options: []
    )
    return ctx.makeImage()
  }

  private static func makeRainStreakSprite(width: Int, height: Int) -> CGImage? {
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: colorSpace,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    let colors = [
      UIColor(white: 1.0, alpha: 0.0).cgColor,
      UIColor(white: 1.0, alpha: 0.45).cgColor,
      UIColor(white: 1.0, alpha: 0.95).cgColor,
      UIColor(white: 1.0, alpha: 0.0).cgColor,
    ] as CFArray
    let locations: [CGFloat] = [0.0, 0.35, 0.88, 1.0]
    guard let grad = CGGradient(colorsSpace: colorSpace, colors: colors, locations: locations) else {
      return nil
    }

    let rect = CGRect(x: CGFloat(width) * 0.25, y: 0, width: CGFloat(width) * 0.5, height: CGFloat(height))
    ctx.clip(to: rect)
    ctx.drawLinearGradient(
      grad,
      start: CGPoint(x: 0, y: CGFloat(height)),
      end: CGPoint(x: 0, y: 0),
      options: []
    )
    return ctx.makeImage()
  }

  /// Photorealistic translucent water droplet on glass:
  /// subtle contact shadow, dark inverted top, crystal-clear center, bright refracted
  /// bottom caustic crescent, and crisp specular upper-left highlight.
  private static func makeGlassDropSprite(size: Int) -> CGImage? {
    let s = CGFloat(size)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
      data: nil,
      width: size,
      height: size,
      bitsPerComponent: 8,
      bytesPerRow: size * 4,
      space: colorSpace,
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    // Slightly elongated oval (gravity-sagged water bead)
    let dropRect = CGRect(
      x: s * 0.17,
      y: s * 0.11,
      width: s * 0.66,
      height: s * 0.78
    )

    // 1. Soft dark contact shadow just underneath the droplet
    if let shadowGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 0.0, green: 0.03, blue: 0.08, alpha: 0.34).cgColor,
        UIColor(red: 0.0, green: 0.03, blue: 0.08, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.55, 1.0]
    ) {
      let shadowCenter = CGPoint(x: s * 0.50, y: s * 0.45)
      ctx.drawRadialGradient(
        shadowGrad,
        startCenter: shadowCenter,
        startRadius: s * 0.10,
        endCenter: shadowCenter,
        endRadius: s * 0.43,
        options: []
      )
    }

    // 2. Clip to droplet silhouette
    ctx.saveGState()
    let dropPath = CGPath(ellipseIn: dropRect, transform: nil)
    ctx.addPath(dropPath)
    ctx.clip()

    // 3. Refractive body gradient (CGContext y=s is top, y=0 is bottom)
    if let bodyGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 0.04, green: 0.09, blue: 0.16, alpha: 0.38).cgColor,
        UIColor(red: 0.72, green: 0.86, blue: 0.98, alpha: 0.10).cgColor,
        UIColor(red: 0.84, green: 0.94, blue: 1.00, alpha: 0.36).cgColor,
        UIColor(red: 0.96, green: 0.99, blue: 1.00, alpha: 0.66).cgColor,
      ] as CFArray,
      locations: [0.0, 0.44, 0.78, 1.0]
    ) {
      ctx.drawLinearGradient(
        bodyGrad,
        start: CGPoint(x: dropRect.midX, y: dropRect.maxY),
        end: CGPoint(x: dropRect.midX, y: dropRect.minY),
        options: []
      )
    }

    // 4. Concentrated bottom caustic glow (convex lens sky refraction)
    if let causticGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 0.92, green: 0.97, blue: 1.0, alpha: 0.48).cgColor,
        UIColor(red: 0.92, green: 0.97, blue: 1.0, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.0, 1.0]
    ) {
      let causticCenter = CGPoint(x: s * 0.50, y: s * 0.24)
      ctx.drawRadialGradient(
        causticGrad,
        startCenter: causticCenter,
        startRadius: 0,
        endCenter: causticCenter,
        endRadius: s * 0.26,
        options: []
      )
    }

    // 5. Crisp upper-left specular highlight
    if let specGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(white: 1.0, alpha: 0.96).cgColor,
        UIColor(white: 1.0, alpha: 0.32).cgColor,
        UIColor(white: 1.0, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.0, 0.45, 1.0]
    ) {
      let specCenter = CGPoint(x: s * 0.38, y: s * 0.69)
      ctx.drawRadialGradient(
        specGrad,
        startCenter: specCenter,
        startRadius: 0,
        endCenter: specCenter,
        endRadius: s * 0.11,
        options: []
      )
    }

    // 6. Subtle secondary micro-glint in lower-right
    if let microGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(white: 1.0, alpha: 0.55).cgColor,
        UIColor(white: 1.0, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.0, 1.0]
    ) {
      let microCenter = CGPoint(x: s * 0.60, y: s * 0.29)
      ctx.drawRadialGradient(
        microGrad,
        startCenter: microCenter,
        startRadius: 0,
        endCenter: microCenter,
        endRadius: s * 0.055,
        options: []
      )
    }

    ctx.restoreGState()

    // 7. Delicate light-catching glass rim
    ctx.addPath(dropPath)
    ctx.setStrokeColor(UIColor(red: 0.88, green: 0.95, blue: 1.0, alpha: 0.28).cgColor)
    ctx.setLineWidth(max(1.0, s * 0.018))
    ctx.strokePath()

    return ctx.makeImage()
  }
}
