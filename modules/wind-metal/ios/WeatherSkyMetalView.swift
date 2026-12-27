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
  private let cardWetRimLayer = CAGradientLayer()
  private let cardSnowCapLayer = CAShapeLayer()
  private let cardFXLayer = CALayer()

  // Weak registry of active card-edge views so drops/clumps overflowing one card
  // can physically fall onto the card directly below it (or fall freely if none).
  private static let cardEdgeRegistry = NSHashTable<WeatherSkyMetalView>.weakObjects()

  // Discrete resting/sliding rain bead on the top border of a card
  private final class RainBead {
    var x: CGFloat
    var volume: CGFloat
    let overflowThreshold: CGFloat
    let aspectJitter: CGFloat
    let layer: CALayer
    var isSliding: Bool = false
    var vx: CGFloat = 0

    init(
      x: CGFloat,
      volume: CGFloat,
      overflowThreshold: CGFloat,
      aspectJitter: CGFloat = CGFloat.random(in: 0.88...1.14),
      layer: CALayer
    ) {
      self.x = x
      self.volume = volume
      self.overflowThreshold = overflowThreshold
      self.aspectJitter = aspectJitter
      self.layer = layer
    }

    var baseSize: CGFloat {
      let c = CGFloat(pow(Double(max(0.20, volume)), 0.38))
      return 2.65 * c + 1.35
    }

    var layerSize: CGSize {
      let b = baseSize
      return CGSize(
        width: b * 1.52 * aspectJitter,
        height: b * 1.00 / sqrt(aspectJitter)
      )
    }

    // Visible glassDropSprite ellipse spans ~66% of layer width
    var visualWidth: CGFloat {
      return layerSize.width * 0.66
    }

    // Bottom of dropRect sits at 0.89*h (0.39*h below center); align flush on y = 0.8
    var restingY: CGFloat {
      return 0.8 - layerSize.height * 0.37
    }
  }

  // Per-card discrete rain & snow simulation state
  private static let snowBinCount = 40
  private static let maxRainBeads = 18
  private static let maxActiveRunners = 3

  private var rainBeads: [RainBead] = []
  private var snowBins: [CGFloat] = Array(repeating: 0, count: WeatherSkyMetalView.snowBinCount)
  private var snowBinBias: [CGFloat] = []
  private var snowSettleAccum: CFTimeInterval = 0

  private var cardSpawnRateScale: CGFloat = 1.0
  private var cardHotspot1: CGFloat = 0.30
  private var cardHotspot2: CGFloat = 0.72
  private var cardTilt: CGFloat = 0.0

  private var accumTimer: Timer?
  private var lastTickTime: CFTimeInterval = 0
  private var activeIncoming: Int = 0
  private var activeRunners: Int = 0
  private var lastAccumKind: String = ""
  private var simGeneration: Int = 0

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

    // Unique per-card non-uniform profile so no two cards accumulate identically
    cardSpawnRateScale = CGFloat.random(in: 0.72...1.32)
    cardHotspot1 = CGFloat.random(in: 0.12...0.88)
    cardHotspot2 = CGFloat.random(in: 0.12...0.88)
    cardTilt = CGFloat.random(in: -0.35...0.35)

    let phase1 = CGFloat.random(in: 0...(2 * .pi))
    let phase2 = CGFloat.random(in: 0...(2 * .pi))
    snowBinBias = (0..<Self.snowBinCount).map { i in
      let u = CGFloat(i) / CGFloat(Self.snowBinCount - 1)
      let wave = 0.28 * sin(u * .pi * 2.3 + phase1) + 0.20 * sin(u * .pi * 5.1 + phase2)
      let jitter = CGFloat.random(in: -0.22...0.22)
      return max(0.32, min(1.65, 0.92 + wave + (u - 0.5) * cardTilt + jitter))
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
    let r = cardCornerRadius()
    cardSnowCapLayer.frame = b
    cardFXLayer.frame = b
    cardWetRimLayer.frame = CGRect(
      x: r * 0.55,
      y: 0,
      width: max(8, b.width - r * 1.1),
      height: 1.6
    )

    if isCardEdge {
      let range = cardTopRange()
      for bead in rainBeads {
        bead.x = max(range.leftX, min(range.rightX, bead.x))
        bead.layer.position = CGPoint(x: bead.x, y: bead.restingY)
      }
      if targetKind == "snow" {
        rebuildSnowPath(animated: false)
      }
    }

    // Pre-warm sky emitter timelines ONLY once real screen bounds are set so particles
    // immediately fill the entire viewport top-to-bottom without clumping at (0, 0).
    // Card-edge accumulation intentionally starts completely empty and builds drop by drop!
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
    updateCardRegistry()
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
    layer.masksToBounds = !enabled
    isOpaque = false
    backgroundColor = .clear
    updateCardRegistry()
    applyWeatherState(animated: false)
    updateAccumulationTimer()
  }

  func setPaused(_ paused: Bool) {
    isExternallyPaused = paused
    updatePauseState()
  }

  private func updateCardRegistry() {
    if isCardEdge && window != nil {
      Self.cardEdgeRegistry.add(self)
    } else {
      Self.cardEdgeRegistry.remove(self)
    }
  }

  private func updatePauseState() {
    let shouldPause = isExternallyPaused || window == nil
    let targetSpeed: Float = shouldPause ? 0.0 : 1.0
    if layer.speed != targetSpeed {
      layer.speed = targetSpeed
    }
    updateAccumulationTimer()
  }

  // MARK: - Discrete Card-Edge Rain & Snow Physics

  private func cardCornerRadius() -> CGFloat {
    return min(22.0, min(bounds.width, bounds.height) * 0.44)
  }

  private func cardTopRange() -> (leftX: CGFloat, rightX: CGFloat) {
    let r = cardCornerRadius()
    let inset = max(10.0, r * 0.62)
    let leftX = inset
    let rightX = max(leftX + 10.0, bounds.width - inset)
    return (leftX, rightX)
  }

  /// Picks a non-uniform landing X along the top edge, biased toward this card's
  /// unique random hotspots so drops naturally form distinct clusters rather than
  /// coating the border evenly.
  private func sampleNonUniformTopX() -> CGFloat {
    let range = cardTopRange()
    let span = range.rightX - range.leftX
    let u: CGFloat
    if CGFloat.random(in: 0..<1) < 0.58 {
      let center = Bool.random() ? cardHotspot1 : cardHotspot2
      let spread = (CGFloat.random(in: -1...1) + CGFloat.random(in: -1...1)) * 0.14
      u = max(0.02, min(0.98, center + spread))
    } else {
      u = CGFloat.random(in: 0.02...0.98)
    }
    return range.leftX + u * span
  }

  private func resetAccumulation() {
    simGeneration += 1
    activeIncoming = 0
    activeRunners = 0
    snowSettleAccum = 0

    let oldBeads = rainBeads
    rainBeads.removeAll()
    for bead in oldBeads {
      bead.layer.removeAllAnimations()
      bead.layer.removeFromSuperlayer()
    }

    if let sublayers = cardFXLayer.sublayers {
      for sub in sublayers {
        sub.removeAllAnimations()
        sub.removeFromSuperlayer()
      }
    }

    for i in 0..<Self.snowBinCount {
      snowBins[i] = 0
    }
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    cardSnowCapLayer.removeAllAnimations()
    cardSnowCapLayer.path = nil
    cardWetRimLayer.opacity = 0
    CATransaction.commit()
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
        lastTickTime = CACurrentMediaTime()
        let timer = Timer(timeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
          self?.stepSimulation()
        }
        RunLoop.main.add(timer, forMode: .common)
        accumTimer = timer
      }
    } else {
      accumTimer?.invalidate()
      accumTimer = nil
    }
  }

  private func stepSimulation() {
    guard isCardEdge, bounds.width > 48, bounds.height > 32, let win = window else { return }

    let now = CACurrentMediaTime()
    let dt = CGFloat(max(0.01, min(0.06, now - lastTickTime)))
    lastTickTime = now

    // Skip spawning new incoming particles for cards far outside the visible viewport
    let winFrame = convert(bounds, to: win)
    let isNearViewport = winFrame.intersects(win.bounds.insetBy(dx: 0, dy: -160))

    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))

    if targetKind == "snow" {
      if isNearViewport {
        let rate = (0.65 + eff * 2.60) * (bounds.width / 340.0) * cardSpawnRateScale
        let prob = min(0.55, rate * dt)
        if activeIncoming < 10 && CGFloat.random(in: 0..<1) < prob {
          spawnIncomingSnowflake(eff: eff)
        }
      }
      snowSettleAccum += CFTimeInterval(dt)
      if snowSettleAccum >= 0.45 {
        snowSettleAccum = 0
        stepSnowSettleAndClumps(eff: eff)
      }
      return
    }

    // Rain / Storm discrete bead physics
    if isNearViewport {
      let rate = (0.75 + eff * 3.30) * (bounds.width / 340.0) * cardSpawnRateScale
      let prob = min(0.60, rate * dt)
      if activeIncoming < 6 && CGFloat.random(in: 0..<1) < prob {
        spawnIncomingRaindrop(eff: eff)
      }
    }

    stepSlidingBeads(dt: dt)
  }

  // MARK: - Rain: Incoming Drops, Animated Coalescence, Overflow & Border Runoff

  private func spawnIncomingRaindrop(eff: CGFloat) {
    let landX = sampleNonUniformTopX()
    let startH = CGFloat.random(in: 38...82)
    let slantX = startH * 0.08 // Subtle natural breeze drift
    let startPt = CGPoint(x: landX + slantX, y: -startH)

    // Wide, realistic raindrop size spectrum: tiny micro-drops, medium drops, occasional plump drops
    let tier = CGFloat.random(in: 0..<1)
    let rawVol: CGFloat
    if tier < 0.38 {
      rawVol = CGFloat.random(in: 0.28...0.75)
    } else if tier < 0.78 {
      rawVol = CGFloat.random(in: 0.90...2.40)
    } else {
      rawVol = CGFloat.random(in: 2.70...5.20)
    }
    let dropVol = rawVol * (0.85 + eff * 0.30)

    // Match incoming glass-bubble size to its actual volume
    let c = CGFloat(pow(Double(max(0.20, dropVol)), 0.38))
    let base = 2.65 * c + 1.35
    let dropW = base * 1.12
    let dropH = base * 1.38
    let endPt = CGPoint(x: landX, y: 0.8 - dropH * 0.34)

    // Bigger heavier drops fall a bit faster; tiny droplets descend more gently (never bullet-fast)
    let sizeSpeedFactor = Double(min(1.0, max(0.0, (dropVol - 0.3) / 4.5)))
    let fallDur = Double.random(in: 0.38...0.56) - sizeSpeedFactor * 0.10

    let bubble = CALayer()
    bubble.contents = Self.glassDropSprite
    bubble.bounds = CGRect(x: 0, y: 0, width: dropW, height: dropH)
    bubble.position = endPt
    bubble.opacity = 0.0
    cardFXLayer.addSublayer(bubble)

    activeIncoming += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak bubble] in
      bubble?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeIncoming > 0 { self.activeIncoming -= 1 }
      self.landRainDrop(at: landX, volume: dropVol, fromAboveCard: false)
    }

    let posAnim = CABasicAnimation(keyPath: "position")
    posAnim.fromValue = NSValue(cgPoint: startPt)
    posAnim.toValue = NSValue(cgPoint: endPt)
    posAnim.duration = fallDur
    posAnim.timingFunction = CAMediaTimingFunction(name: .easeIn)
    posAnim.fillMode = .forwards
    posAnim.isRemovedOnCompletion = false

    let alphaAnim = CAKeyframeAnimation(keyPath: "opacity")
    alphaAnim.values = [0.0, 0.78, 0.96]
    alphaAnim.keyTimes = [0.0, 0.36, 1.0]
    alphaAnim.duration = fallDur
    alphaAnim.fillMode = .forwards
    alphaAnim.isRemovedOnCompletion = false

    let stretchY = CABasicAnimation(keyPath: "transform.scale.y")
    stretchY.fromValue = 0.90
    stretchY.toValue = 1.12
    stretchY.duration = fallDur
    stretchY.fillMode = .forwards
    stretchY.isRemovedOnCompletion = false

    bubble.add(posAnim, forKey: "fall")
    bubble.add(alphaAnim, forKey: "fadeIn")
    bubble.add(stretchY, forKey: "airStretch")
    CATransaction.commit()
  }

  private func spawnMicroSplash(at x: CGFloat, intensity: CGFloat, isSnow: Bool = false) {
    let count = intensity > 1.25 ? 3 : 2
    for _ in 0..<count {
      let dot = CALayer()
      let sz = isSnow ? CGFloat.random(in: 2.0...3.4) : CGFloat.random(in: 2.4...4.0)
      dot.contents = isSnow ? Self.snowSprite : Self.glassDropSprite
      dot.bounds = CGRect(x: 0, y: 0, width: sz, height: sz)
      dot.position = CGPoint(x: x, y: 0.2)
      dot.opacity = 0.0
      cardFXLayer.addSublayer(dot)

      let dx = CGFloat.random(in: -8.5...8.5) * intensity
      let peakY = -CGFloat.random(in: 4.5...10.5) * intensity
      let dur = Double.random(in: 0.18...0.28)

      let path = UIBezierPath()
      path.move(to: CGPoint(x: x, y: 0.2))
      path.addQuadCurve(
        to: CGPoint(x: x + dx, y: 0.6),
        controlPoint: CGPoint(x: x + dx * 0.5, y: peakY)
      )

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak dot] in
        dot?.removeFromSuperlayer()
      }

      let pos = CAKeyframeAnimation(keyPath: "position")
      pos.path = path.cgPath
      pos.duration = dur
      pos.timingFunction = CAMediaTimingFunction(name: .easeOut)
      pos.fillMode = .forwards
      pos.isRemovedOnCompletion = false

      let op = CAKeyframeAnimation(keyPath: "opacity")
      op.values = [0.78, 0.58, 0.0]
      op.keyTimes = [0.0, 0.45, 1.0]
      op.duration = dur
      op.fillMode = .forwards
      op.isRemovedOnCompletion = false

      dot.add(pos, forKey: "splashArc")
      dot.add(op, forKey: "splashFade")
      CATransaction.commit()
    }
  }

  private func landRainDrop(at rawX: CGFloat, volume addVol: CGFloat, fromAboveCard: Bool) {
    guard isCardEdge, bounds.width > 48 else { return }
    let range = cardTopRange()
    let x = max(range.leftX, min(range.rightX, rawX))

    // Only medium/large impacts produce tiny translucent bubble splashes (micro-droplets settle softly)
    if fromAboveCard || addVol >= 1.35 {
      spawnMicroSplash(at: x, intensity: fromAboveCard ? 1.25 : 0.85, isSnow: false)
    }

    // Find closest non-sliding bead within capture reach so drops visibly join existing beads
    var bestBead: RainBead?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    for bead in rainBeads where !bead.isSliding {
      let dist = abs(bead.x - x)
      let captureRadius = bead.visualWidth * 0.70 + 5.0
      if dist <= captureRadius && dist < bestDist {
        bestDist = dist
        bestBead = bead
      }
    }

    // If the border is already busy, fold into nearest bead within a wider radius
    if bestBead == nil && rainBeads.count >= Self.maxRainBeads {
      for bead in rainBeads where !bead.isSliding {
        let dist = abs(bead.x - x)
        if dist < 28.0 && dist < bestDist {
          bestDist = dist
          bestBead = bead
        }
      }
    }

    if let target = bestBead {
      // Animate the landed glass bubble visibly gliding into the target bead (coalescence!)
      let jc = CGFloat(pow(Double(max(0.20, addVol)), 0.38))
      let jBase = 2.65 * jc + 1.35
      let joinW = jBase * 1.45
      let joinH = jBase * 0.96
      let joinStart = CGPoint(x: x, y: 0.8 - joinH * 0.37)

      let newVol = target.volume + addVol
      let weightedX = (target.x * target.volume + x * addVol) / max(0.01, newVol)
      target.x = max(range.leftX, min(range.rightX, weightedX))
      target.volume = newVol

      let joinEnd = CGPoint(x: target.x, y: target.restingY)

      if abs(joinStart.x - joinEnd.x) > 1.6 {
        let joinLayer = CALayer()
        joinLayer.contents = Self.glassDropSprite
        joinLayer.bounds = CGRect(x: 0, y: 0, width: joinW, height: joinH)
        joinLayer.position = joinEnd
        joinLayer.opacity = 0.0
        cardFXLayer.addSublayer(joinLayer)

        let mergeDur: CFTimeInterval = 0.18
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak joinLayer] in
          joinLayer?.removeFromSuperlayer()
        }

        let slide = CABasicAnimation(keyPath: "position")
        slide.fromValue = NSValue(cgPoint: joinStart)
        slide.toValue = NSValue(cgPoint: joinEnd)
        slide.duration = mergeDur
        slide.timingFunction = CAMediaTimingFunction(name: .easeIn)
        slide.fillMode = .forwards
        slide.isRemovedOnCompletion = false

        let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
        sx.values = [0.90, 1.34, 0.45]
        sx.keyTimes = [0.0, 0.55, 1.0]
        sx.duration = mergeDur

        let fade = CAKeyframeAnimation(keyPath: "opacity")
        fade.values = [0.94, 0.85, 0.0]
        fade.keyTimes = [0.0, 0.65, 1.0]
        fade.duration = mergeDur
        fade.fillMode = .forwards
        fade.isRemovedOnCompletion = false

        joinLayer.add(slide, forKey: "joinSlide")
        joinLayer.add(sx, forKey: "joinStretch")
        joinLayer.add(fade, forKey: "joinFade")
        CATransaction.commit()
      }

      updateBeadVisual(target, animated: true, jiggle: true)
      checkBeadMerges(around: target)
    } else if rainBeads.count < Self.maxRainBeads {
      // Spawn a brand-new discrete glass bead at the impact spot
      let beadLayer = CALayer()
      beadLayer.contents = Self.glassDropSprite
      beadLayer.opacity = 0.96
      cardFXLayer.addSublayer(beadLayer)

      let bead = RainBead(
        x: x,
        volume: addVol,
        overflowThreshold: CGFloat.random(in: 9.5...18.5),
        layer: beadLayer
      )
      let sz = bead.layerSize
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      beadLayer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
      beadLayer.position = CGPoint(x: bead.x, y: bead.restingY)
      CATransaction.commit()

      // Soft glass-bubble landing squash & settle
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = [0.72, 1.24, 0.91, 1.05, 1.0]
      sx.keyTimes = [0.0, 0.34, 0.62, 0.84, 1.0]
      sx.duration = 0.28

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = [1.34, 0.74, 1.12, 0.96, 1.0]
      sy.keyTimes = [0.0, 0.34, 0.62, 0.84, 1.0]
      sy.duration = 0.28

      beadLayer.add(sx, forKey: "plopX")
      beadLayer.add(sy, forKey: "plopY")

      rainBeads.append(bead)
      checkBeadMerges(around: bead)
    }

    updateWetRimOpacity()
  }

  private func updateBeadVisual(_ bead: RainBead, animated: Bool, jiggle: Bool) {
    let sz = bead.layerSize
    let targetBounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
    let targetPos = CGPoint(x: bead.x, y: bead.restingY)

    CATransaction.begin()
    if animated {
      CATransaction.setDisableActions(false)
      CATransaction.setAnimationDuration(0.18)
    } else {
      CATransaction.setDisableActions(true)
    }
    bead.layer.bounds = targetBounds
    bead.layer.position = targetPos
    CATransaction.commit()

    if jiggle {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = [1.0, 1.24, 0.88, 1.07, 1.0]
      sx.keyTimes = [0.0, 0.26, 0.54, 0.80, 1.0]
      sx.duration = 0.32

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = [1.0, 0.76, 1.16, 0.94, 1.0]
      sy.keyTimes = [0.0, 0.26, 0.54, 0.80, 1.0]
      sy.duration = 0.32

      bead.layer.add(sx, forKey: "jiggleX")
      bead.layer.add(sy, forKey: "jiggleY")
    }
  }

  /// Coalesces touching neighboring beads with a visible slide-and-absorb animation.
  private func checkBeadMerges(around seed: RainBead) {
    let range = cardTopRange()
    var current = seed

    while true {
      var neighborIdx: Int?
      for (idx, other) in rainBeads.enumerated() {
        if other === current || other.isSliding { continue }
        let touchDist = (current.visualWidth + other.visualWidth) * 0.52 + 1.6
        if abs(other.x - current.x) < touchDist {
          neighborIdx = idx
          break
        }
      }
      guard let idx = neighborIdx else { break }

      let other = rainBeads[idx]
      let survivor: RainBead
      let absorbed: RainBead
      if other.volume > current.volume {
        survivor = other
        absorbed = current
      } else {
        survivor = current
        absorbed = other
      }

      if let removeIdx = rainBeads.firstIndex(where: { $0 === absorbed }) {
        rainBeads.remove(at: removeIdx)
      }

      let totalVol = survivor.volume + absorbed.volume
      let mergedX = (survivor.x * survivor.volume + absorbed.x * absorbed.volume) / max(0.01, totalVol)
      survivor.x = max(range.leftX, min(range.rightX, mergedX))
      survivor.volume = totalVol

      // Animate the absorbed bead gliding across the border into the survivor
      let absorbedLayer = absorbed.layer
      let startPt = absorbedLayer.position
      let endPt = CGPoint(x: survivor.x, y: survivor.restingY)
      let dur: CFTimeInterval = 0.20

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak absorbedLayer] in
        absorbedLayer?.removeFromSuperlayer()
      }

      let slide = CABasicAnimation(keyPath: "position")
      slide.fromValue = NSValue(cgPoint: startPt)
      slide.toValue = NSValue(cgPoint: endPt)
      slide.duration = dur
      slide.timingFunction = CAMediaTimingFunction(name: .easeIn)
      slide.fillMode = .forwards
      slide.isRemovedOnCompletion = false

      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = [1.0, 1.38, 0.55]
      sx.keyTimes = [0.0, 0.50, 1.0]
      sx.duration = dur

      let fade = CAKeyframeAnimation(keyPath: "opacity")
      fade.values = [0.95, 0.85, 0.0]
      fade.keyTimes = [0.0, 0.60, 1.0]
      fade.duration = dur
      fade.fillMode = .forwards
      fade.isRemovedOnCompletion = false

      absorbedLayer.add(slide, forKey: "coalesceSlide")
      absorbedLayer.add(sx, forKey: "coalesceStretch")
      absorbedLayer.add(fade, forKey: "coalesceFade")
      CATransaction.commit()

      updateBeadVisual(survivor, animated: true, jiggle: true)
      current = survivor
    }
  }

  private func stepSlidingBeads(dt: CGFloat) {
    let range = cardTopRange()
    let midX = bounds.width * 0.5 + cardTilt * bounds.width * 0.10

    var slidingCount = rainBeads.reduce(0) { $0 + ($1.isSliding ? 1 : 0) }

    // 1. Trigger overflow when a bead gets heavy enough (or heavy near a corner)
    for bead in rainBeads where !bead.isSliding {
      guard activeRunners + slidingCount < Self.maxActiveRunners else { break }
      let nearLeft = bead.x < range.leftX + 18.0
      let nearRight = bead.x > range.rightX - 18.0
      let cornerFactor: CGFloat = (nearLeft || nearRight) ? 0.58 : 1.0
      if bead.volume >= bead.overflowThreshold * cornerFactor {
        bead.isSliding = true
        let goLeft: Bool = nearLeft ? true : (nearRight ? false : (bead.x < midX))
        let dir: CGFloat = goLeft ? -1.0 : 1.0
        bead.vx = dir * CGFloat.random(in: 20.0...34.0)
        slidingCount += 1
      }
    }

    // 2. Advance sliding beads, sweeping up & absorbing any beads in their path
    let sliders = rainBeads.filter { $0.isSliding }
    guard !sliders.isEmpty else { return }

    var removedAny = false
    for slider in sliders {
      guard rainBeads.contains(where: { $0 === slider }) else { continue }
      let dir: CGFloat = slider.vx >= 0 ? 1.0 : -1.0
      let accel: CGFloat = 78.0 + slider.volume * 3.8
      slider.vx = max(-165.0, min(165.0, slider.vx + dir * accel * dt))
      slider.x += slider.vx * dt

      // Sweep & absorb other beads encountered while gliding toward the corner
      var absorbedList: [RainBead] = []
      for other in rainBeads where other !== slider {
        let touch = (slider.visualWidth + other.visualWidth) * 0.55 + 1.5
        if abs(other.x - slider.x) < touch {
          absorbedList.append(other)
        }
      }

      if !absorbedList.isEmpty {
        for victim in absorbedList {
          if let idx = rainBeads.firstIndex(where: { $0 === victim }) {
            rainBeads.remove(at: idx)
            removedAny = true
          }
          slider.volume += victim.volume * 0.85
          slider.vx = max(-175.0, min(175.0, slider.vx * 1.08))

          let vLayer = victim.layer
          let startPt = vLayer.position
          let endPt = CGPoint(x: slider.x, y: slider.restingY)
          CATransaction.begin()
          CATransaction.setCompletionBlock { [weak vLayer] in
            vLayer?.removeFromSuperlayer()
          }
          let snap = CABasicAnimation(keyPath: "position")
          snap.fromValue = NSValue(cgPoint: startPt)
          snap.toValue = NSValue(cgPoint: endPt)
          snap.duration = 0.11
          snap.fillMode = .forwards
          snap.isRemovedOnCompletion = false
          let fade = CABasicAnimation(keyPath: "opacity")
          fade.fromValue = 0.9
          fade.toValue = 0.0
          fade.duration = 0.11
          fade.fillMode = .forwards
          fade.isRemovedOnCompletion = false
          vLayer.add(snap, forKey: "sweepSnap")
          vLayer.add(fade, forKey: "sweepFade")
          CATransaction.commit()
        }
        updateBeadVisual(slider, animated: true, jiggle: true)
      }

      // Check if the sliding water mass reached the left or right rounded corner
      if slider.x <= range.leftX + 1.5 || slider.x >= range.rightX - 1.5 {
        let isLeft = slider.x <= range.leftX + 1.5
        let vol = slider.volume
        if let idx = rainBeads.firstIndex(where: { $0 === slider }) {
          rainBeads.remove(at: idx)
          removedAny = true
        }
        slider.layer.removeAllAnimations()
        slider.layer.removeFromSuperlayer()
        spawnWaterBorderRunner(isLeft: isLeft, volume: vol)
      } else {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        slider.layer.position = CGPoint(x: slider.x, y: slider.restingY)
        slider.layer.transform = CATransform3DMakeScale(1.16, 0.88, 1.0)
        CATransaction.commit()
      }
    }

    if removedAny {
      updateWetRimOpacity()
    }
  }

  private func updateWetRimOpacity() {
    guard isCardEdge else { return }
    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))
    let totalVol = rainBeads.reduce(CGFloat(0)) { $0 + $1.volume }
    let wetness = min(1.0, totalVol / 30.0)
    CATransaction.begin()
    CATransaction.setDisableActions(false)
    CATransaction.setAnimationDuration(1.50)
    cardWetRimLayer.opacity = Float(wetness * (0.24 + eff * 0.26))
    CATransaction.commit()
  }

  /// Launches an overflowing water slug ("mucchietto d'acqua") that breaks away from the
  /// top edge (leaving a small remnant bead — scorporazione), rounds the exact 22pt corner,
  /// stretches down the outer vertical border leaving a subtle self-evaporating wet sheen
  /// + tiny evaporating micro-beads, and detaches to drip onto the card below or fall freely.
  private func spawnWaterBorderRunner(isLeft: Bool, volume: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 44 else { return }

    let r = cardCornerRadius()
    let range = cardTopRange()

    // Scorporazione: leave a small residual bead clinging near the corner lip
    if volume > 4.5 && rainBeads.count < Self.maxRainBeads {
      let remVol = min(2.4, volume * 0.22)
      let remX = isLeft ? (range.leftX + 4.5) : (range.rightX - 4.5)
      let remLayer = CALayer()
      remLayer.contents = Self.glassDropSprite
      remLayer.opacity = 0.92
      cardFXLayer.addSublayer(remLayer)

      let rem = RainBead(
        x: remX,
        volume: remVol,
        overflowThreshold: CGFloat.random(in: 9.5...18.5),
        layer: remLayer
      )
      let rsz = rem.layerSize
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      remLayer.bounds = CGRect(x: 0, y: 0, width: rsz.width, height: rsz.height)
      remLayer.position = CGPoint(x: rem.x, y: rem.restingY)
      CATransaction.commit()

      // Elastic recoil as the heavy slug breaks free
      let recoil = CAKeyframeAnimation(keyPath: "transform.scale.x")
      recoil.values = [1.42, 0.84, 1.08, 1.0]
      recoil.keyTimes = [0.0, 0.38, 0.72, 1.0]
      recoil.duration = 0.30
      remLayer.add(recoil, forKey: "recoilX")
      rainBeads.append(rem)
    }

    let runVol = max(3.0, volume * 0.78)
    let c = CGFloat(pow(Double(runVol), 0.38))
    let base = 2.65 * c + 1.55
    let blobW = base * 1.18
    let blobH = base * 1.46

    // ~72% curl gently around the bottom rounded corner to drip onto a lower card;
    // ~28% detach right off the outer vertical edge and fall freely.
    let curlUnderBottom = CGFloat.random(in: 0..<1) < 0.72
    let offset: CGFloat = 1.2
    let arcRadius = r + offset

    let path = UIBezierPath()
    let detachPt: CGPoint

    if isLeft {
      path.move(to: CGPoint(x: r + 2.0, y: -offset))
      path.addLine(to: CGPoint(x: r, y: -offset))
      path.addArc(
        withCenter: CGPoint(x: r, y: r),
        radius: arcRadius,
        startAngle: -.pi * 0.5,
        endAngle: .pi,
        clockwise: false
      )
      if curlUnderBottom && h > r * 2.1 {
        path.addLine(to: CGPoint(x: -offset, y: h - r))
        let endAngle: CGFloat = .pi * 0.72
        path.addArc(
          withCenter: CGPoint(x: r, y: h - r),
          radius: arcRadius,
          startAngle: .pi,
          endAngle: endAngle,
          clockwise: false
        )
        detachPt = CGPoint(
          x: r + cos(endAngle) * arcRadius,
          y: (h - r) + sin(endAngle) * arcRadius
        )
      } else {
        let stopY = max(r + 12.0, h - r * 0.85)
        path.addLine(to: CGPoint(x: -offset, y: stopY))
        detachPt = CGPoint(x: -offset, y: stopY)
      }
    } else {
      path.move(to: CGPoint(x: w - r - 2.0, y: -offset))
      path.addLine(to: CGPoint(x: w - r, y: -offset))
      path.addArc(
        withCenter: CGPoint(x: w - r, y: r),
        radius: arcRadius,
        startAngle: -.pi * 0.5,
        endAngle: 0,
        clockwise: true
      )
      if curlUnderBottom && h > r * 2.1 {
        path.addLine(to: CGPoint(x: w + offset, y: h - r))
        let endAngle: CGFloat = .pi * 0.28
        path.addArc(
          withCenter: CGPoint(x: w - r, y: h - r),
          radius: arcRadius,
          startAngle: 0,
          endAngle: endAngle,
          clockwise: true
        )
        detachPt = CGPoint(
          x: (w - r) + cos(endAngle) * arcRadius,
          y: (h - r) + sin(endAngle) * arcRadius
        )
      } else {
        let stopY = max(r + 12.0, h - r * 0.85)
        path.addLine(to: CGPoint(x: w + offset, y: stopY))
        detachPt = CGPoint(x: w + offset, y: stopY)
      }
    }

    // Duration scales realistically with card height and water mass
    let approxLen = Double(r * 1.6 + max(20.0, h - r * 1.8))
    let speedPtsPerSec = Double(min(165.0, 68.0 + runVol * 4.5))
    let duration = max(0.90, min(2.45, approxLen / speedPtsPerSec))

    // 1. Delicate self-evaporating wet sheen whose tail smoothly chases the drop
    //    (zero lingering hard stripe, zero abrupt disappearance!)
    let trailLayer = CAShapeLayer()
    trailLayer.path = path.cgPath
    trailLayer.fillColor = nil
    trailLayer.strokeColor = UIColor(red: 0.86, green: 0.95, blue: 1.0, alpha: 0.16).cgColor
    trailLayer.lineWidth = min(1.35, max(0.75, base * 0.14))
    trailLayer.lineCap = .round
    trailLayer.strokeStart = 1.0
    trailLayer.strokeEnd = 1.0
    trailLayer.opacity = 0.0
    cardFXLayer.addSublayer(trailLayer)

    let trailTotalDur = duration * 1.32
    let trailStartTime = trailLayer.convertTime(CACurrentMediaTime(), from: nil)

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak trailLayer] in
      trailLayer?.removeFromSuperlayer()
    }

    let strokeEndAnim = CABasicAnimation(keyPath: "strokeEnd")
    strokeEndAnim.fromValue = 0.0
    strokeEndAnim.toValue = 1.0
    strokeEndAnim.duration = duration
    strokeEndAnim.timingFunction = CAMediaTimingFunction(name: .easeIn)
    strokeEndAnim.fillMode = .both
    strokeEndAnim.isRemovedOnCompletion = false

    let strokeStartAnim = CABasicAnimation(keyPath: "strokeStart")
    strokeStartAnim.fromValue = 0.0
    strokeStartAnim.toValue = 1.0
    strokeStartAnim.beginTime = trailStartTime + duration * 0.16
    strokeStartAnim.duration = trailTotalDur - duration * 0.16
    strokeStartAnim.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    strokeStartAnim.fillMode = .both
    strokeStartAnim.isRemovedOnCompletion = false

    let trailAlpha = CAKeyframeAnimation(keyPath: "opacity")
    trailAlpha.values = [0.0, 0.95, 0.65, 0.0]
    trailAlpha.keyTimes = [0.0, 0.14, 0.70, 1.0]
    trailAlpha.duration = trailTotalDur
    trailAlpha.fillMode = .both
    trailAlpha.isRemovedOnCompletion = false

    trailLayer.add(strokeEndAnim, forKey: "trailHead")
    trailLayer.add(strokeStartAnim, forKey: "trailTail")
    trailLayer.add(trailAlpha, forKey: "trailAlpha")
    CATransaction.commit()

    // 1b. Leave 1-2 tiny glistening micro-beads clinging along the vertical track as it passes
    if h > r * 2.4 {
      let sideX: CGFloat = isLeft ? -offset : (w + offset)
      let beadCount = Bool.random() ? 2 : 1
      for idx in 0..<beadCount {
        let frac = CGFloat.random(in: (idx == 0 ? 0.25...0.52 : 0.56...0.82))
        let beadY = r + (h - r * 2.0) * frac
        let microSize = CGFloat.random(in: 2.4...3.8)
        let micro = CALayer()
        micro.contents = Self.glassDropSprite
        micro.bounds = CGRect(x: 0, y: 0, width: microSize * 0.85, height: microSize * 1.10)
        micro.position = CGPoint(x: sideX, y: beadY)
        micro.opacity = 0.0
        cardFXLayer.addSublayer(micro)

        let appearDelay = duration * Double(0.20 + frac * 0.65)
        let lifeDur = Double.random(in: 2.0...3.2)
        let mStart = micro.convertTime(CACurrentMediaTime(), from: nil) + appearDelay

        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak micro] in
          micro?.removeFromSuperlayer()
        }

        let mAlpha = CAKeyframeAnimation(keyPath: "opacity")
        mAlpha.values = [0.0, 0.84, 0.72, 0.0]
        mAlpha.keyTimes = [0.0, 0.08, 0.55, 1.0]
        mAlpha.beginTime = mStart
        mAlpha.duration = lifeDur
        mAlpha.fillMode = .both
        mAlpha.isRemovedOnCompletion = false

        let mScale = CABasicAnimation(keyPath: "transform.scale")
        mScale.fromValue = 1.0
        mScale.toValue = 0.45
        mScale.beginTime = mStart
        mScale.duration = lifeDur
        mScale.fillMode = .both
        mScale.isRemovedOnCompletion = false

        micro.add(mAlpha, forKey: "microAlpha")
        micro.add(mScale, forKey: "microShrink")
        CATransaction.commit()
      }
    }

    // 2. Main water blob ("mucchietto") stretching vertically along the side border
    let blobLayer = CALayer()
    blobLayer.contents = Self.glassDropSprite
    blobLayer.bounds = CGRect(x: 0, y: 0, width: blobW, height: blobH)
    blobLayer.position = detachPt
    blobLayer.opacity = 0.95
    cardFXLayer.addSublayer(blobLayer)

    activeRunners += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak blobLayer] in
      blobLayer?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeRunners > 0 { self.activeRunners -= 1 }
      self.detachAndFall(
        from: detachPt,
        isLeft: isLeft,
        volume: runVol,
        isSnow: false,
        preferFreeFall: !curlUnderBottom
      )
    }

    let posAnim = CAKeyframeAnimation(keyPath: "position")
    posAnim.path = path.cgPath
    posAnim.duration = duration
    posAnim.calculationMode = .paced
    posAnim.timingFunction = CAMediaTimingFunction(name: .easeIn)
    posAnim.fillMode = .forwards
    posAnim.isRemovedOnCompletion = false

    // Organic deformation: flat on top -> round at corner -> elongated rivulet down side -> hanging swell
    let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
    sx.values = [1.22, 1.02, 0.76, 0.82, 0.74, 0.96]
    sx.keyTimes = [0.0, 0.16, 0.36, 0.62, 0.84, 1.0]
    sx.duration = duration
    sx.fillMode = .forwards
    sx.isRemovedOnCompletion = false

    let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
    sy.values = [0.78, 1.00, 1.42, 1.30, 1.46, 1.22]
    sy.keyTimes = [0.0, 0.16, 0.36, 0.62, 0.84, 1.0]
    sy.duration = duration
    sy.fillMode = .forwards
    sy.isRemovedOnCompletion = false

    blobLayer.add(posAnim, forKey: "borderRun")
    blobLayer.add(sx, forKey: "stretchX")
    blobLayer.add(sy, forKey: "stretchY")
    CATransaction.commit()

    // 3. Occasional smaller trailing satellite droplet breaking off behind the main slug
    if runVol > 5.0 && Bool.random() {
      let satLayer = CALayer()
      satLayer.contents = Self.glassDropSprite
      satLayer.bounds = CGRect(x: 0, y: 0, width: blobW * 0.48, height: blobH * 0.50)
      satLayer.position = detachPt
      satLayer.opacity = 0.0
      cardFXLayer.addSublayer(satLayer)

      let satDur = duration * 1.15
      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak satLayer] in
        satLayer?.removeFromSuperlayer()
      }
      let satStart = satLayer.convertTime(CACurrentMediaTime(), from: nil) + 0.18
      let satPos = CAKeyframeAnimation(keyPath: "position")
      satPos.path = path.cgPath
      satPos.duration = satDur
      satPos.calculationMode = .paced
      satPos.timingFunction = CAMediaTimingFunction(name: .easeIn)
      satPos.beginTime = satStart
      satPos.fillMode = .both
      satPos.isRemovedOnCompletion = false

      let satOp = CAKeyframeAnimation(keyPath: "opacity")
      satOp.values = [0.0, 0.78, 0.60, 0.0]
      satOp.keyTimes = [0.0, 0.15, 0.65, 1.0]
      satOp.duration = satDur
      satOp.beginTime = satStart
      satOp.fillMode = .both
      satOp.isRemovedOnCompletion = false

      satLayer.add(satPos, forKey: "satRun")
      satLayer.add(satOp, forKey: "satFade")
      CATransaction.commit()
    }
  }

  // MARK: - Snow: Discrete Falling Flakes, Animated Drift Growth & Break-Off Clumps

  private func snowHeightAt(x: CGFloat) -> CGFloat {
    let range = cardTopRange()
    let span = max(1.0, range.rightX - range.leftX)
    let u = max(0.0, min(1.0, (x - range.leftX) / span))
    let idx = min(Self.snowBinCount - 1, max(0, Int(round(u * CGFloat(Self.snowBinCount - 1)))))
    let edgeTaper = min(1.0, min(u, 1.0 - u) * 8.0)
    return snowBins[idx] * edgeTaper
  }

  private func spawnIncomingSnowflake(eff: CGFloat) {
    let landX = sampleNonUniformTopX()
    let pileH = snowHeightAt(x: landX)
    let landY = -pileH + 0.3
    let startH = CGFloat.random(in: 54...108)
    let startDrift = CGFloat.random(in: -22...22)
    let swayAmp = CGFloat.random(in: 8...18) * (Bool.random() ? 1.0 : -1.0)
    let flakeSize = CGFloat.random(in: 4.0...7.2) * (0.88 + eff * 0.25)
    let fallDur = Double.random(in: 1.4...2.4)
    let depositAmt = CGFloat.random(in: 0.42...0.78) * (0.85 + eff * 0.40)

    let path = UIBezierPath()
    let p0 = CGPoint(x: landX + startDrift, y: -startH)
    let p1 = CGPoint(x: landX + startDrift * 0.55 + swayAmp, y: -startH * 0.66)
    let p2 = CGPoint(x: landX + startDrift * 0.20 - swayAmp * 0.75, y: -startH * 0.30)
    let p3 = CGPoint(x: landX, y: landY)
    path.move(to: p0)
    path.addCurve(to: p3, controlPoint1: p1, controlPoint2: p2)

    let flake = CALayer()
    flake.contents = Self.snowSprite
    flake.bounds = CGRect(x: 0, y: 0, width: flakeSize, height: flakeSize)
    flake.position = p3
    flake.opacity = 0.0
    cardFXLayer.addSublayer(flake)

    activeIncoming += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak flake] in
      flake?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeIncoming > 0 { self.activeIncoming -= 1 }
      self.depositSnow(at: landX, amount: depositAmt, animate: true)
    }

    let pos = CAKeyframeAnimation(keyPath: "position")
    pos.path = path.cgPath
    pos.duration = fallDur
    pos.calculationMode = .paced
    pos.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false

    let alpha = CAKeyframeAnimation(keyPath: "opacity")
    alpha.values = [0.0, 0.88, 0.92]
    alpha.keyTimes = [0.0, 0.22, 1.0]
    alpha.duration = fallDur
    alpha.fillMode = .forwards
    alpha.isRemovedOnCompletion = false

    flake.add(pos, forKey: "flakeFall")
    flake.add(alpha, forKey: "flakeFade")
    CATransaction.commit()
  }

  private func depositSnow(at rawX: CGFloat, amount: CGFloat, animate: Bool) {
    guard isCardEdge, bounds.width > 48 else { return }
    let range = cardTopRange()
    let span = max(1.0, range.rightX - range.leftX)
    let u = max(0.0, min(1.0, (rawX - range.leftX) / span))
    let centerIdx = u * CGFloat(Self.snowBinCount - 1)
    let eff = min(1.0, targetIntensity)
    let maxH: CGFloat = 5.2 + eff * 6.2
    let sigma: CGFloat = 1.45

    let lo = max(1, Int(floor(centerIdx - 4)))
    let hi = min(Self.snowBinCount - 2, Int(ceil(centerIdx + 4)))
    if lo <= hi {
      for i in lo...hi {
        let d = CGFloat(i) - centerIdx
        let w = exp(-(d * d) / (2.0 * sigma * sigma))
        let bias = snowBinBias[i]
        snowBins[i] = min(maxH * 1.15, snowBins[i] + amount * w * bias)
      }
    }

    rebuildSnowPath(animated: animate)
  }

  private func stepSnowSettleAndClumps(eff: CGFloat) {
    guard isCardEdge, bounds.width > 48, bounds.height > 36 else { return }
    let maxVal = snowBins.max() ?? 0
    guard maxVal > 0.1 else { return }

    let maxH: CGFloat = 5.2 + eff * 6.2
    var next = snowBins
    // Gentle organic settling (preserves distinct bumpy drifts)
    for i in 1..<(Self.snowBinCount - 1) {
      let avg = (snowBins[i - 1] + snowBins[i + 1]) * 0.5
      next[i] = snowBins[i] + (avg - snowBins[i]) * 0.045
      if next[i] > maxH {
        let excess = next[i] - maxH
        next[i] = maxH
        if i < Self.snowBinCount / 2 {
          next[max(1, i - 1)] += excess * 0.72
        } else {
          next[min(Self.snowBinCount - 2, i + 1)] += excess * 0.72
        }
      }
    }
    next[0] = 0
    next[Self.snowBinCount - 1] = 0
    snowBins = next

    // Check corner snow overhangs -> break off a clump ("mucchietto di neve")!
    let leftLoad = (snowBins[1] + snowBins[2] + snowBins[3] + snowBins[4]) * 0.25
    let rightLoad = (
      snowBins[Self.snowBinCount - 2] +
      snowBins[Self.snowBinCount - 3] +
      snowBins[Self.snowBinCount - 4] +
      snowBins[Self.snowBinCount - 5]
    ) * 0.25
    let clumpThreshold = CGFloat.random(in: 3.3...5.8)

    if activeRunners < Self.maxActiveRunners && leftLoad > clumpThreshold && CGFloat.random(in: 0..<1) < 0.38 {
      let taken = leftLoad * 0.55
      for i in 1...4 { snowBins[i] *= 0.45 }
      spawnSnowCornerClump(isLeft: true, volume: max(1.4, taken))
    }

    if activeRunners < Self.maxActiveRunners && rightLoad > clumpThreshold && CGFloat.random(in: 0..<1) < 0.38 {
      let taken = rightLoad * 0.55
      for i in (Self.snowBinCount - 5)...(Self.snowBinCount - 2) { snowBins[i] *= 0.45 }
      spawnSnowCornerClump(isLeft: false, volume: max(1.4, taken))
    }

    rebuildSnowPath(animated: true)
  }

  private func spawnSnowCornerClump(isLeft: Bool, volume: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 40 else { return }

    let r = cardCornerRadius()
    let clumpSize = max(6.5, min(11.5, 5.5 + volume * 1.1))

    // Composite organic snow clump (main puff + 2 offset sub-puffs)
    let clump = CALayer()
    clump.bounds = CGRect(x: 0, y: 0, width: clumpSize, height: clumpSize)
    clump.opacity = 0.96

    let mainPuff = CALayer()
    mainPuff.contents = Self.snowSprite
    mainPuff.frame = clump.bounds
    clump.addSublayer(mainPuff)

    let sub1 = CALayer()
    sub1.contents = Self.snowSprite
    sub1.frame = CGRect(x: -clumpSize * 0.22, y: clumpSize * 0.14, width: clumpSize * 0.70, height: clumpSize * 0.70)
    clump.addSublayer(sub1)

    let sub2 = CALayer()
    sub2.contents = Self.snowSprite
    sub2.frame = CGRect(x: clumpSize * 0.36, y: clumpSize * 0.18, width: clumpSize * 0.62, height: clumpSize * 0.62)
    clump.addSublayer(sub2)

    cardFXLayer.addSublayer(clump)

    let offset: CGFloat = 2.0
    let arcR = r + offset
    let rollPath = UIBezierPath()
    let detachPt: CGPoint

    if isLeft {
      rollPath.move(to: CGPoint(x: r + 5.0, y: -offset))
      rollPath.addLine(to: CGPoint(x: r, y: -offset))
      rollPath.addArc(
        withCenter: CGPoint(x: r, y: r),
        radius: arcR,
        startAngle: -.pi * 0.5,
        endAngle: .pi,
        clockwise: false
      )
      detachPt = CGPoint(x: -offset, y: r + 2.0)
      rollPath.addLine(to: detachPt)
    } else {
      rollPath.move(to: CGPoint(x: w - r - 5.0, y: -offset))
      rollPath.addLine(to: CGPoint(x: w - r, y: -offset))
      rollPath.addArc(
        withCenter: CGPoint(x: w - r, y: r),
        radius: arcR,
        startAngle: -.pi * 0.5,
        endAngle: 0,
        clockwise: true
      )
      detachPt = CGPoint(x: w + offset, y: r + 2.0)
      rollPath.addLine(to: detachPt)
    }

    clump.position = detachPt
    let rollDur: CFTimeInterval = 0.40

    activeRunners += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak clump] in
      clump?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeRunners > 0 { self.activeRunners -= 1 }
      self.detachAndFall(
        from: detachPt,
        isLeft: isLeft,
        volume: volume,
        isSnow: true,
        preferFreeFall: CGFloat.random(in: 0..<1) < 0.30
      )
    }

    let pos = CAKeyframeAnimation(keyPath: "position")
    pos.path = rollPath.cgPath
    pos.duration = rollDur
    pos.calculationMode = .paced
    pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false

    let spin = CABasicAnimation(keyPath: "transform.rotation.z")
    spin.fromValue = 0.0
    spin.toValue = isLeft ? -CGFloat.pi * 0.65 : CGFloat.pi * 0.65
    spin.duration = rollDur

    clump.add(pos, forKey: "clumpRoll")
    clump.add(spin, forKey: "clumpSpin")
    CATransaction.commit()
  }

  /// Builds a fixed-topology UIBezierPath for smooth CoreAnimation path morphing.
  private func makeSnowPath(heights: [CGFloat]) -> CGPath? {
    let w = bounds.width
    guard w > 48 else { return nil }
    let range = cardTopRange()
    let span = range.rightX - range.leftX

    var pts: [CGPoint] = []
    pts.reserveCapacity(Self.snowBinCount)
    for i in 0..<Self.snowBinCount {
      let u = CGFloat(i) / CGFloat(Self.snowBinCount - 1)
      let x = range.leftX + u * span
      let edgeTaper = min(1.0, min(u, 1.0 - u) * 8.0)
      let h = heights[i] * edgeTaper
      pts.append(CGPoint(x: x, y: -h))
    }

    let path = UIBezierPath()
    path.move(to: CGPoint(x: range.leftX, y: 0.9))
    path.addLine(to: pts[0])
    for i in 1..<(pts.count - 1) {
      let mid = CGPoint(
        x: (pts[i].x + pts[i + 1].x) * 0.5,
        y: (pts[i].y + pts[i + 1].y) * 0.5
      )
      path.addQuadCurve(to: mid, controlPoint: pts[i])
    }
    path.addLine(to: pts[pts.count - 1])
    path.addLine(to: CGPoint(x: range.rightX, y: 0.9))
    path.close()
    return path.cgPath
  }

  private func rebuildSnowPath(animated: Bool) {
    let maxVal = snowBins.max() ?? 0
    if maxVal < 0.05 || bounds.width <= 48 {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      cardSnowCapLayer.removeAnimation(forKey: "snowMorph")
      cardSnowCapLayer.path = nil
      CATransaction.commit()
      return
    }

    guard let newPath = makeSnowPath(heights: snowBins) else { return }

    if animated {
      let fromPath: CGPath?
      if let pres = cardSnowCapLayer.presentation()?.path {
        fromPath = pres
      } else if let cur = cardSnowCapLayer.path {
        fromPath = cur
      } else {
        fromPath = makeSnowPath(heights: Array(repeating: 0, count: Self.snowBinCount))
      }

      if let startPath = fromPath {
        let anim = CABasicAnimation(keyPath: "path")
        anim.fromValue = startPath
        anim.toValue = newPath
        anim.duration = 0.24
        anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        cardSnowCapLayer.add(anim, forKey: "snowMorph")
      }
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    cardSnowCapLayer.path = newPath
    CATransaction.commit()
  }

  // MARK: - Card-to-Card Drop Handoff & Free Fall

  private func findCardBelow(
    dropLocalPoint: CGPoint
  ) -> (target: WeatherSkyMetalView, localX: CGFloat, endPointInSelf: CGPoint, distance: CGFloat)? {
    guard let win = self.window else { return nil }
    let winPt = convert(dropLocalPoint, to: win)

    var bestTarget: WeatherSkyMetalView?
    var bestLocalX: CGFloat = 0
    var bestEndInSelf: CGPoint = dropLocalPoint
    var bestDist: CGFloat = .greatestFiniteMagnitude

    for other in Self.cardEdgeRegistry.allObjects {
      if other === self { continue }
      guard other.isCardEdge, other.window === win, !other.isHidden, other.alpha > 0.05 else {
        continue
      }
      let otherRect = other.convert(other.bounds, to: win)
      guard otherRect.width > 48, otherRect.height > 24 else { continue }
      let dist = otherRect.minY - winPt.y
      guard dist > 4.0 && dist <= 260.0 else { continue }
      guard winPt.x >= otherRect.minX - 10.0 && winPt.x <= otherRect.maxX + 10.0 else { continue }

      if dist < bestDist {
        bestDist = dist
        bestTarget = other
        let otherRange = other.cardTopRange()
        let rawLocalX = winPt.x - otherRect.minX
        let clampedX = max(otherRange.leftX, min(otherRange.rightX, rawLocalX))
        bestLocalX = clampedX
        let landWinPt = CGPoint(x: otherRect.minX + clampedX, y: otherRect.minY)
        bestEndInSelf = convert(landWinPt, from: win)
      }
    }

    if let target = bestTarget {
      return (target, bestLocalX, bestEndInSelf, bestDist)
    }
    return nil
  }

  private func detachAndFall(
    from detachPt: CGPoint,
    isLeft: Bool,
    volume: CGFloat,
    isSnow: Bool,
    preferFreeFall: Bool
  ) {
    guard window != nil else { return }

    let below = preferFreeFall ? nil : findCardBelow(dropLocalPoint: detachPt)

    let fallLayer = CALayer()
    if isSnow {
      let sz = max(6.0, min(10.5, 5.2 + volume))
      fallLayer.contents = Self.snowSprite
      fallLayer.bounds = CGRect(x: 0, y: 0, width: sz, height: sz)
    } else {
      let c = CGFloat(pow(Double(max(0.8, volume)), 0.38))
      let base = 2.65 * c + 1.50
      fallLayer.contents = Self.glassDropSprite
      fallLayer.bounds = CGRect(x: 0, y: 0, width: base * 0.96, height: base * 1.42)
    }
    cardFXLayer.addSublayer(fallLayer)

    if let hit = below {
      let endPt = hit.endPointInSelf
      fallLayer.position = endPt
      fallLayer.opacity = 0.94

      let gravity: Double = isSnow ? 520.0 : 1200.0
      let dur = max(0.16, min(0.62, sqrt(2.0 * Double(hit.distance) / gravity)))
      let targetView = hit.target
      let targetX = hit.localX
      let handoffVol = isSnow ? max(0.8, volume * 0.72) : max(1.0, volume * 0.65)
      let gen = simGeneration

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak self, weak fallLayer, weak targetView] in
        fallLayer?.removeFromSuperlayer()
        guard let self = self, self.simGeneration == gen else { return }
        targetView?.receiveDrop(localX: targetX, volume: handoffVol, isSnow: isSnow)
      }

      if isSnow {
        let sway = CGFloat.random(in: -7...7)
        let path = UIBezierPath()
        path.move(to: detachPt)
        path.addQuadCurve(
          to: endPt,
          controlPoint: CGPoint(
            x: (detachPt.x + endPt.x) * 0.5 + sway,
            y: detachPt.y + hit.distance * 0.5
          )
        )
        let anim = CAKeyframeAnimation(keyPath: "position")
        anim.path = path.cgPath
        anim.duration = dur
        anim.timingFunction = CAMediaTimingFunction(name: .easeIn)
        anim.fillMode = .forwards
        anim.isRemovedOnCompletion = false
        fallLayer.add(anim, forKey: "fallToCard")
      } else {
        let anim = CABasicAnimation(keyPath: "position")
        anim.fromValue = NSValue(cgPoint: detachPt)
        anim.toValue = NSValue(cgPoint: endPt)
        anim.duration = dur
        anim.timingFunction = CAMediaTimingFunction(name: .easeIn)
        anim.fillMode = .forwards
        anim.isRemovedOnCompletion = false
        fallLayer.add(anim, forKey: "fallToCard")
      }
      CATransaction.commit()
    } else {
      // No card below (or detached freely off the outer side) -> drift gently outward
      // so it never clips behind a lower card edge, fading and tapering smoothly to 0.
      let freeDist = CGFloat.random(in: 165...235)
      let outwardSign: CGFloat = isLeft ? -1.0 : 1.0
      let driftX = isSnow
        ? (outwardSign * CGFloat.random(in: 4...18))
        : (outwardSign * CGFloat.random(in: 1.5...5.5))
      let endPt = CGPoint(x: detachPt.x + driftX, y: detachPt.y + freeDist)
      fallLayer.position = endPt
      fallLayer.opacity = 0.0

      let dur: CFTimeInterval = isSnow ? Double.random(in: 0.85...1.15) : Double.random(in: 0.62...0.88)

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak fallLayer] in
        fallLayer?.removeFromSuperlayer()
      }

      let pos = CABasicAnimation(keyPath: "position")
      pos.fromValue = NSValue(cgPoint: detachPt)
      pos.toValue = NSValue(cgPoint: endPt)
      pos.duration = dur
      pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
      pos.fillMode = .both
      pos.isRemovedOnCompletion = false

      let fade = CAKeyframeAnimation(keyPath: "opacity")
      fade.values = [0.92, 0.78, 0.36, 0.0]
      fade.keyTimes = [0.0, 0.36, 0.72, 1.0]
      fade.duration = dur
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false

      let shrink = CABasicAnimation(keyPath: "transform.scale")
      shrink.fromValue = 1.0
      shrink.toValue = 0.56
      shrink.duration = dur
      shrink.timingFunction = CAMediaTimingFunction(name: .easeIn)
      shrink.fillMode = .both
      shrink.isRemovedOnCompletion = false

      fallLayer.add(pos, forKey: "freeFall")
      fallLayer.add(fade, forKey: "freeFade")
      fallLayer.add(shrink, forKey: "freeShrink")
      CATransaction.commit()
    }
  }

  /// Receives a water drop or snow clump falling from a card above onto this card's top border.
  func receiveDrop(localX: CGFloat, volume: CGFloat, isSnow: Bool) {
    guard isCardEdge, bounds.width > 48, window != nil, !isExternallyPaused else { return }
    if isSnow {
      guard targetKind == "snow" else { return }
      spawnMicroSplash(at: localX, intensity: 1.05, isSnow: true)
      depositSnow(at: localX, amount: volume, animate: true)
    } else {
      guard targetKind == "rain" || targetKind == "storm" else { return }
      landRainDrop(at: localX, volume: volume, fromAboveCard: true)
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
    // Subtle wet specular sheen along the top glass border (ramps from 0 as beads accumulate)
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

    // Organic accumulated snow pillow resting along the top border (grows flake by flake)
    cardSnowCapLayer.fillColor = UIColor(red: 0.95, green: 0.98, blue: 1.0, alpha: 0.94).cgColor
    cardSnowCapLayer.strokeColor = UIColor(white: 1.0, alpha: 0.45).cgColor
    cardSnowCapLayer.lineWidth = 0.5
    cardSnowCapLayer.shadowColor = UIColor(red: 0.08, green: 0.16, blue: 0.28, alpha: 0.48).cgColor
    cardSnowCapLayer.shadowOffset = CGSize(width: 0, height: 1.5)
    cardSnowCapLayer.shadowRadius = 2.6
    cardSnowCapLayer.shadowOpacity = 1.0
    cardSnowCapLayer.opacity = 0
    cardSnowCapLayer.isHidden = true
    layer.addSublayer(cardSnowCapLayer)

    // Container for discrete falling drops, beads, coalescing drops, runners, wet trails & snow clumps
    cardFXLayer.masksToBounds = false
    cardFXLayer.isHidden = true
    layer.addSublayer(cardFXLayer)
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
    cardWetRimLayer.isHidden = hideCard
    cardSnowCapLayer.isHidden = hideCard
    cardFXLayer.isHidden = hideCard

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
