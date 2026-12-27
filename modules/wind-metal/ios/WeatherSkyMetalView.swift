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
  // Unified discrete background glass-pane droplet container (active when !isCardEdge)
  private let skyGlassFXLayer = CALayer()

  // Card-edge weather layers (active only when isCardEdge == true)
  private let cardWaterFilmLayer = CAShapeLayer()
  private let cardWetRimLayer = CAGradientLayer()
  private let cardSnowCapLayer = CAShapeLayer()
  private let cardFXLayer = CALayer()

  // Weak registry of active card-edge views so drops/clumps overflowing one card
  // can physically fall onto the card directly below it (or fall freely if none).
  private static let cardEdgeRegistry = NSHashTable<WeatherSkyMetalView>.weakObjects()

  // Discrete resting rain bead on the top border of a card (never slides from center!)
  private final class RainBead {
    var x: CGFloat
    var volume: CGFloat
    let overflowThreshold: CGFloat
    let aspectJitter: CGFloat
    let layer: CALayer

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

  // Discrete drop clinging to or sliding down the outer left/right vertical border of a card.
  // Stops at variable heights based on weight/thickness and merges cumulatively with later drops!
  private final class SideBead {
    let isLeft: Bool
    var y: CGFloat
    var volume: CGFloat
    let layer: CALayer
    var isMoving: Bool
    var vy: CGFloat
    var stopY: CGFloat
    var reachesBottom: Bool
    var wakeAccum: CGFloat = 0

    init(
      isLeft: Bool,
      y: CGFloat,
      volume: CGFloat,
      layer: CALayer,
      isMoving: Bool,
      vy: CGFloat,
      stopY: CGFloat,
      reachesBottom: Bool
    ) {
      self.isLeft = isLeft
      self.y = y
      self.volume = volume
      self.layer = layer
      self.isMoving = isMoving
      self.vy = vy
      self.stopY = stopY
      self.reachesBottom = reachesBottom
    }

    var baseSize: CGFloat {
      let c = CGFloat(pow(Double(max(0.4, volume)), 0.38))
      return 2.60 * c + 1.45
    }

    var layerSize: CGSize {
      let b = baseSize
      return CGSize(width: b * 1.02, height: b * 1.48)
    }

    var visualHeight: CGFloat {
      return layerSize.height * 0.78
    }
  }

  // Discrete glass-pane droplet on the background sky (same realistic coalesce/slide physics,
  // no oversized artificial blobs!)
  private final class BgGlassDrop {
    var x: CGFloat
    var y: CGFloat
    var volume: CGFloat
    let slideThreshold: CGFloat
    let aspectJitter: CGFloat
    let layer: CALayer
    var isSliding: Bool = false
    var vy: CGFloat = 0
    var stopY: CGFloat = 0
    var reachesBottom: Bool = false
    var wakeAccum: CGFloat = 0
    var age: CFTimeInterval = 0

    init(
      x: CGFloat,
      y: CGFloat,
      volume: CGFloat,
      slideThreshold: CGFloat,
      aspectJitter: CGFloat = CGFloat.random(in: 0.90...1.12),
      layer: CALayer
    ) {
      self.x = x
      self.y = y
      self.volume = volume
      self.slideThreshold = slideThreshold
      self.aspectJitter = aspectJitter
      self.layer = layer
    }

    var baseSize: CGFloat {
      let c = CGFloat(pow(Double(max(0.25, volume)), 0.36))
      return 2.55 * c + 1.50
    }

    var layerSize: CGSize {
      let b = baseSize
      let stretch: CGFloat = isSliding ? 1.24 : 1.04
      return CGSize(width: b * 1.08 * aspectJitter, height: b * stretch)
    }

    var visualRadius: CGFloat {
      return layerSize.width * 0.34
    }
  }

  // Per-card & background discrete rain/snow simulation state
  private static let snowBinCount = 40
  private static let patinaBinCount = 32
  private static let maxRainBeads = 18
  private static let maxSideBeadsPerSide = 6
  private static let maxBgGlassDrops = 34
  private static let maxActiveRunners = 3

  private var rainBeads: [RainBead] = []
  private var sideBeads: [SideBead] = []
  private var bgDrops: [BgGlassDrop] = []

  private var topPatinaBins: [CGFloat] = Array(repeating: 0, count: WeatherSkyMetalView.patinaBinCount)
  private var patinaDiffuseAccum: CFTimeInterval = 0
  private var cornerCooldownLeft: CFTimeInterval = 0
  private var cornerCooldownRight: CFTimeInterval = 0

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

    // Unified discrete background glass-pane droplet container (behind cards)
    skyGlassFXLayer.frame = b

    // Card-edge weather geometry (top rim)
    let r = cardCornerRadius()
    cardWaterFilmLayer.frame = b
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
      for sb in sideBeads {
        let sx: CGFloat = sb.isLeft ? -1.2 : (b.width + 1.2)
        sb.y = max(r, min(max(r, b.height - r), sb.y))
        sb.layer.position = CGPoint(x: sx, y: sb.y)
      }
      if targetKind == "snow" {
        rebuildSnowPath(animated: false)
      } else {
        rebuildWaterFilmPath(animated: false)
      }
    }

    // Pre-warm distant sky emitter timelines ONLY once real screen bounds are set so particles
    // immediately fill the viewport without clumping at (0, 0).
    // Card-edge AND background glass droplets intentionally start empty and build drop by drop!
    if !hasLaidOutBounds {
      hasLaidOutBounds = true
      let now = CACurrentMediaTime()
      starsEmitter.beginTime = now - 10.0
      cloudsEmitter.beginTime = now - 24.0
      fogEmitter.beginTime = now - 20.0
      rainEmitter.beginTime = now - 3.0
      snowEmitter.beginTime = now - 18.0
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
    patinaDiffuseAccum = 0
    cornerCooldownLeft = 0
    cornerCooldownRight = 0

    let oldBeads = rainBeads
    rainBeads.removeAll()
    for bead in oldBeads {
      bead.layer.removeAllAnimations()
      bead.layer.removeFromSuperlayer()
    }

    let oldSides = sideBeads
    sideBeads.removeAll()
    for sb in oldSides {
      sb.layer.removeAllAnimations()
      sb.layer.removeFromSuperlayer()
    }

    let oldBg = bgDrops
    bgDrops.removeAll()
    for bd in oldBg {
      bd.layer.removeAllAnimations()
      bd.layer.removeFromSuperlayer()
    }

    if let sublayers = cardFXLayer.sublayers {
      for sub in sublayers {
        sub.removeAllAnimations()
        sub.removeFromSuperlayer()
      }
    }

    if let bgSublayers = skyGlassFXLayer.sublayers {
      for sub in bgSublayers {
        sub.removeAllAnimations()
        sub.removeFromSuperlayer()
      }
    }

    for i in 0..<Self.patinaBinCount {
      topPatinaBins[i] = 0
    }
    for i in 0..<Self.snowBinCount {
      snowBins[i] = 0
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    cardWaterFilmLayer.removeAllAnimations()
    cardWaterFilmLayer.path = nil
    cardSnowCapLayer.removeAllAnimations()
    cardSnowCapLayer.path = nil
    cardWetRimLayer.opacity = 0
    CATransaction.commit()
  }

  private func updateAccumulationTimer() {
    let isRain = (targetKind == "rain" || targetKind == "storm")
    let isSnow = (targetKind == "snow")
    let activePrecip = isRain || isSnow
    let precipFamily = isSnow ? "snow" : (isRain ? "rain" : "")

    if precipFamily != lastAccumKind {
      lastAccumKind = precipFamily
      resetAccumulation()
    }

    // Run discrete physics on card borders (rain/storm/snow) AND on background glass (rain/storm)
    let needsSim = isCardEdge ? activePrecip : isRain
    let shouldRun = needsSim && !isExternallyPaused && window != nil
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
    guard bounds.width > 48, bounds.height > 32, let win = window else { return }

    let now = CACurrentMediaTime()
    let dt = CGFloat(max(0.01, min(0.06, now - lastTickTime)))
    lastTickTime = now

    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))

    // Background full-screen glass pane (behind cards): unified discrete droplet physics
    if !isCardEdge {
      if targetKind == "rain" || targetKind == "storm" {
        stepBackgroundGlassDrops(dt: dt, eff: eff)
      }
      return
    }

    // Skip spawning new incoming particles for cards far outside the visible viewport
    let winFrame = convert(bounds, to: win)
    let isNearViewport = winFrame.intersects(win.bounds.insetBy(dx: 0, dy: -160))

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

    // Rain / Storm discrete card-edge physics:
    // 1. Varied glass-bubble drops fall and merge on top edge into clusters & water patina
    // 2. Center beads stay put; water patina spreads outward until sides overflow
    // 3. Side border beads stop at weight-dependent heights & merge cumulatively
    // 4. Heavy drops wrap under bottom corner (surface tension) or drip onto card below
    if isNearViewport {
      let rate = (0.85 + eff * 3.40) * (bounds.width / 340.0) * cardSpawnRateScale
      let prob = min(0.62, rate * dt)
      if activeIncoming < 6 && CGFloat.random(in: 0..<1) < prob {
        spawnIncomingRaindrop(eff: eff)
      }
    }

    stepTopPatinaAndCornerOverflow(dt: dt)
    stepSideBeads(dt: dt)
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

    // Feed a subtle local contribution into the non-uniform top water patina
    addTopPatina(at: x, amount: addVol * 0.14)

    // Find closest bead within capture reach so drops visibly join existing beads
    var bestBead: RainBead?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    for bead in rainBeads {
      let dist = abs(bead.x - x)
      let captureRadius = bead.visualWidth * 0.72 + 5.2
      if dist <= captureRadius && dist < bestDist {
        bestDist = dist
        bestBead = bead
      }
    }

    // If the border is already crowded, fold into nearest bead within a wider radius
    if bestBead == nil && rainBeads.count >= Self.maxRainBeads {
      for bead in rainBeads {
        let dist = abs(bead.x - x)
        if dist < 30.0 && dist < bestDist {
          bestDist = dist
          bestBead = bead
        }
      }
    }

    let cornerZone: CGFloat = 26.0
    var touchedBead: RainBead?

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
      touchedBead = checkBeadMerges(around: target)
    } else if rainBeads.count < Self.maxRainBeads {
      // Spawn a brand-new discrete glass bead at the impact spot
      let beadLayer = CALayer()
      beadLayer.contents = Self.glassDropSprite
      beadLayer.opacity = 0.96
      cardFXLayer.addSublayer(beadLayer)

      let bead = RainBead(
        x: x,
        volume: addVol,
        overflowThreshold: CGFloat.random(in: 9.0...16.5),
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
      touchedBead = checkBeadMerges(around: bead)
    }

    // Center beads NEVER take off skating horizontally across the middle!
    // When an interior bead saturates, its excess flattens smoothly into the water patina,
    // which gradually spreads outward until the edges accumulate enough to overflow.
    if let b = touchedBead {
      let isInterior = (b.x > range.leftX + cornerZone) && (b.x < range.rightX - cornerZone)
      let interiorCap: CGFloat = 10.5
      if isInterior && b.volume > interiorCap {
        let excess = b.volume - interiorCap
        b.volume = interiorCap
        addTopPatina(at: b.x, amount: excess * 0.42)
        updateBeadVisual(b, animated: true, jiggle: false)
      }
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
  @discardableResult
  private func checkBeadMerges(around seed: RainBead) -> RainBead {
    let range = cardTopRange()
    var current = seed

    while true {
      var neighborIdx: Int?
      for (idx, other) in rainBeads.enumerated() {
        if other === current { continue }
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
      absorbedLayer.opacity = 0.0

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

    return current
  }

  // MARK: - Top Water Patina ("patina di acqua") & Edge-Only Overflow

  private func addTopPatina(at x: CGFloat, amount: CGFloat) {
    guard bounds.width > 48 else { return }
    let range = cardTopRange()
    let span = max(1.0, range.rightX - range.leftX)
    let u = max(0.0, min(1.0, (x - range.leftX) / span))
    let centerIdx = u * CGFloat(Self.patinaBinCount - 1)
    let sigma: CGFloat = 1.85
    let maxPatina: CGFloat = 2.6

    let lo = max(1, Int(floor(centerIdx - 4)))
    let hi = min(Self.patinaBinCount - 2, Int(ceil(centerIdx + 4)))
    if lo <= hi {
      for i in lo...hi {
        let d = CGFloat(i) - centerIdx
        let w = exp(-(d * d) / (2.0 * sigma * sigma))
        topPatinaBins[i] = min(maxPatina, topPatinaBins[i] + amount * w)
      }
    }
  }

  private func stepTopPatinaAndCornerOverflow(dt: CGFloat) {
    guard bounds.width > 48, bounds.height > 40 else { return }
    if cornerCooldownLeft > 0 { cornerCooldownLeft = max(0, cornerCooldownLeft - CFTimeInterval(dt)) }
    if cornerCooldownRight > 0 { cornerCooldownRight = max(0, cornerCooldownRight - CFTimeInterval(dt)) }

    patinaDiffuseAccum += CFTimeInterval(dt)
    if patinaDiffuseAccum >= 0.18 {
      patinaDiffuseAccum = 0

      // Gentle lateral capillary spreading of the water patina: when drops accumulate
      // heavily anywhere along the top edge, the film slowly spreads outward toward the corners.
      let maxVal = topPatinaBins.max() ?? 0
      if maxVal > 0.04 {
        let filmCap: CGFloat = 1.95
        var next = topPatinaBins
        for i in 1..<(Self.patinaBinCount - 1) {
          let avg = (topPatinaBins[i - 1] + topPatinaBins[i + 1]) * 0.5
          next[i] = topPatinaBins[i] + (avg - topPatinaBins[i]) * 0.14
          if next[i] > filmCap {
            let excess = next[i] - filmCap
            next[i] = filmCap
            if i < Self.patinaBinCount / 2 {
              next[max(1, i - 1)] += excess * 0.80
            } else {
              next[min(Self.patinaBinCount - 2, i + 1)] += excess * 0.80
            }
          }
        }
        next[0] = 0
        next[Self.patinaBinCount - 1] = 0
        topPatinaBins = next
        rebuildWaterFilmPath(animated: true)
      }
    }

    // ONLY drops / water patina at the LEFT or RIGHT outer corners break loose and run down the sides!
    guard activeRunners < Self.maxActiveRunners else { return }
    let range = cardTopRange()
    let cornerZone: CGFloat = 26.0

    // Left corner check
    if cornerCooldownLeft <= 0 {
      let leftPatina = (topPatinaBins[1] + topPatinaBins[2] + topPatinaBins[3] + topPatinaBins[4]) * 0.25
      let leftBead = rainBeads
        .filter { $0.x <= range.leftX + cornerZone }
        .max(by: { $0.volume < $1.volume })

      let beadTriggers = (leftBead != nil) && (leftBead!.volume >= leftBead!.overflowThreshold * 0.62)
      let patinaTriggers = leftPatina >= CGFloat.random(in: 1.05...1.65)

      if beadTriggers || patinaTriggers {
        var releaseVol: CGFloat = 0
        if let lb = leftBead {
          // Scorporazione: leave a small clinging remnant bead near the corner
          let remVol = min(2.0, lb.volume * 0.24)
          releaseVol += max(2.2, lb.volume - remVol)
          lb.volume = remVol
          updateBeadVisual(lb, animated: true, jiggle: true)
        }
        if leftPatina > 0.25 {
          releaseVol += leftPatina * 3.4
          for i in 1...4 { topPatinaBins[i] *= 0.48 }
          rebuildWaterFilmPath(animated: true)
        }
        cornerCooldownLeft = Double.random(in: 0.9...1.8)
        launchTopCornerRollover(isLeft: true, volume: max(2.8, releaseVol))
        updateWetRimOpacity()
      }
    }

    // Right corner check
    if cornerCooldownRight <= 0 && activeRunners < Self.maxActiveRunners {
      let n = Self.patinaBinCount
      let rightPatina = (topPatinaBins[n - 2] + topPatinaBins[n - 3] + topPatinaBins[n - 4] + topPatinaBins[n - 5]) * 0.25
      let rightBead = rainBeads
        .filter { $0.x >= range.rightX - cornerZone }
        .max(by: { $0.volume < $1.volume })

      let beadTriggers = (rightBead != nil) && (rightBead!.volume >= rightBead!.overflowThreshold * 0.62)
      let patinaTriggers = rightPatina >= CGFloat.random(in: 1.05...1.65)

      if beadTriggers || patinaTriggers {
        var releaseVol: CGFloat = 0
        if let rb = rightBead {
          let remVol = min(2.0, rb.volume * 0.24)
          releaseVol += max(2.2, rb.volume - remVol)
          rb.volume = remVol
          updateBeadVisual(rb, animated: true, jiggle: true)
        }
        if rightPatina > 0.25 {
          releaseVol += rightPatina * 3.4
          for i in (n - 5)...(n - 2) { topPatinaBins[i] *= 0.48 }
          rebuildWaterFilmPath(animated: true)
        }
        cornerCooldownRight = Double.random(in: 0.9...1.8)
        launchTopCornerRollover(isLeft: false, volume: max(2.8, releaseVol))
        updateWetRimOpacity()
      }
    }
  }

  private func makePatinaPath(heights: [CGFloat]) -> CGPath? {
    let w = bounds.width
    guard w > 48 else { return nil }
    let range = cardTopRange()
    let span = range.rightX - range.leftX

    var pts: [CGPoint] = []
    pts.reserveCapacity(Self.patinaBinCount)
    for i in 0..<Self.patinaBinCount {
      let u = CGFloat(i) / CGFloat(Self.patinaBinCount - 1)
      let x = range.leftX + u * span
      let edgeTaper = min(1.0, min(u, 1.0 - u) * 7.5)
      let h = min(2.2, heights[i]) * edgeTaper
      pts.append(CGPoint(x: x, y: -h))
    }

    let path = UIBezierPath()
    path.move(to: CGPoint(x: range.leftX, y: 0.8))
    path.addLine(to: pts[0])
    for i in 1..<(pts.count - 1) {
      let mid = CGPoint(
        x: (pts[i].x + pts[i + 1].x) * 0.5,
        y: (pts[i].y + pts[i + 1].y) * 0.5
      )
      path.addQuadCurve(to: mid, controlPoint: pts[i])
    }
    path.addLine(to: pts[pts.count - 1])
    path.addLine(to: CGPoint(x: range.rightX, y: 0.8))
    path.close()
    return path.cgPath
  }

  private func rebuildWaterFilmPath(animated: Bool) {
    let maxVal = topPatinaBins.max() ?? 0
    if maxVal < 0.14 || bounds.width <= 48 {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      cardWaterFilmLayer.removeAnimation(forKey: "patinaMorph")
      cardWaterFilmLayer.path = nil
      CATransaction.commit()
      return
    }

    guard let newPath = makePatinaPath(heights: topPatinaBins) else { return }

    if animated {
      let fromPath: CGPath?
      if let pres = cardWaterFilmLayer.presentation()?.path {
        fromPath = pres
      } else if let cur = cardWaterFilmLayer.path {
        fromPath = cur
      } else {
        fromPath = makePatinaPath(heights: Array(repeating: 0, count: Self.patinaBinCount))
      }

      if let startPath = fromPath {
        let anim = CABasicAnimation(keyPath: "path")
        anim.fromValue = startPath
        anim.toValue = newPath
        anim.duration = 0.28
        anim.timingFunction = CAMediaTimingFunction(name: .easeOut)
        cardWaterFilmLayer.add(anim, forKey: "patinaMorph")
      }
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    cardWaterFilmLayer.path = newPath
    CATransaction.commit()
  }

  private func updateWetRimOpacity() {
    guard isCardEdge else { return }
    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))
    let beadVol = rainBeads.reduce(CGFloat(0)) { $0 + $1.volume }
    let patinaSum = topPatinaBins.reduce(CGFloat(0), +)
    let wetness = min(1.0, (beadVol + patinaSum * 2.0) / 34.0)
    CATransaction.begin()
    CATransaction.setDisableActions(false)
    CATransaction.setAnimationDuration(1.40)
    cardWetRimLayer.opacity = Float(wetness * (0.22 + eff * 0.24))
    CATransaction.commit()
  }

  // MARK: - Side Border Physics: Top Corner Roll, Weight-Based Stopping, Cumulative Side Merging & Under-Card Crawl

  /// Rolls an overflowing drop around the exact 22pt top corner arc, then hands off
  /// smoothly into a live SideBead on the vertical side edge.
  private func launchTopCornerRollover(isLeft: Bool, volume: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 44 else { return }

    let r = cardCornerRadius()
    let offset: CGFloat = 1.2
    let arcRadius = r + offset

    let path = UIBezierPath()
    let endPt: CGPoint
    if isLeft {
      path.move(to: CGPoint(x: r + 3.0, y: -offset))
      path.addLine(to: CGPoint(x: r, y: -offset))
      path.addArc(
        withCenter: CGPoint(x: r, y: r),
        radius: arcRadius,
        startAngle: -.pi * 0.5,
        endAngle: .pi,
        clockwise: false
      )
      endPt = CGPoint(x: -offset, y: r)
    } else {
      path.move(to: CGPoint(x: w - r - 3.0, y: -offset))
      path.addLine(to: CGPoint(x: w - r, y: -offset))
      path.addArc(
        withCenter: CGPoint(x: w - r, y: r),
        radius: arcRadius,
        startAngle: -.pi * 0.5,
        endAngle: 0,
        clockwise: true
      )
      endPt = CGPoint(x: w + offset, y: r)
    }

    let c = CGFloat(pow(Double(max(0.4, volume)), 0.38))
    let base = 2.60 * c + 1.45
    let rollLayer = CALayer()
    rollLayer.contents = Self.glassDropSprite
    rollLayer.bounds = CGRect(x: 0, y: 0, width: base * 1.02, height: base * 1.48)
    rollLayer.position = endPt
    rollLayer.opacity = 0.95
    cardFXLayer.addSublayer(rollLayer)

    let rollDur: CFTimeInterval = max(0.28, min(0.46, 0.44 - Double(min(volume, 14.0)) * 0.01))

    activeRunners += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak rollLayer] in
      rollLayer?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeRunners > 0 { self.activeRunners -= 1 }
      self.spawnSideBead(isLeft: isLeft, startY: r, volume: volume)
    }

    let pos = CAKeyframeAnimation(keyPath: "position")
    pos.path = path.cgPath
    pos.duration = rollDur
    pos.calculationMode = .paced
    pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false

    let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
    sx.values = [1.26, 1.04, 0.88]
    sx.keyTimes = [0.0, 0.50, 1.0]
    sx.duration = rollDur

    let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
    sy.values = [0.76, 1.00, 1.18]
    sy.keyTimes = [0.0, 0.50, 1.0]
    sy.duration = rollDur

    rollLayer.add(pos, forKey: "cornerRoll")
    rollLayer.add(sx, forKey: "cornerSX")
    rollLayer.add(sy, forKey: "cornerSY")
    CATransaction.commit()
  }

  private func computeSideSlidePlan(currentY: CGFloat, volume: CGFloat) -> (stopY: CGFloat, reachesBottom: Bool) {
    let r = cardCornerRadius()
    let bottomY = max(r + 6.0, bounds.height - r)
    let remaining = max(0.0, bottomY - currentY)
    // Heavy/thick drops make it all the way to the bottom corner; lighter drops stop partway
    // down the side border and wait for future drops to merge with them!
    let fullRunThreshold = CGFloat.random(in: 8.0...13.0)
    if volume >= fullRunThreshold || remaining < 12.0 {
      return (bottomY, true)
    }
    let ratio = min(0.90, max(0.16, (volume / fullRunThreshold) * CGFloat.random(in: 0.72...1.08)))
    let targetY = min(bottomY - 4.0, currentY + remaining * ratio)
    return (targetY, false)
  }

  private func spawnSideBead(isLeft: Bool, startY: CGFloat, volume: CGFloat) {
    guard isCardEdge, bounds.width > 48, bounds.height > 44 else { return }
    let offset: CGFloat = 1.2
    let sideX: CGFloat = isLeft ? -offset : (bounds.width + offset)
    let plan = computeSideSlidePlan(currentY: startY, volume: volume)

    let beadLayer = CALayer()
    beadLayer.contents = Self.glassDropSprite
    beadLayer.opacity = 0.95
    cardFXLayer.addSublayer(beadLayer)

    let sb = SideBead(
      isLeft: isLeft,
      y: startY,
      volume: volume,
      layer: beadLayer,
      isMoving: true,
      vy: 28.0 + min(45.0, volume * 3.8),
      stopY: plan.stopY,
      reachesBottom: plan.reachesBottom
    )
    let sz = sb.layerSize
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    beadLayer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
    beadLayer.position = CGPoint(x: sideX, y: sb.y)
    CATransaction.commit()

    sideBeads.append(sb)
    trimRestingSideBeads(isLeft: isLeft)
  }

  private func trimRestingSideBeads(isLeft: Bool) {
    let restingOnSide = sideBeads.filter { $0.isLeft == isLeft && !$0.isMoving }
    guard restingOnSide.count > Self.maxSideBeadsPerSide else { return }
    if let victim = restingOnSide.min(by: { $0.volume < $1.volume }) {
      if let idx = sideBeads.firstIndex(where: { $0 === victim }) {
        sideBeads.remove(at: idx)
      }
      let vLayer = victim.layer
      vLayer.opacity = 0.0
      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak vLayer] in
        vLayer?.removeFromSuperlayer()
      }
      let fade = CABasicAnimation(keyPath: "opacity")
      fade.fromValue = 0.92
      fade.toValue = 0.0
      fade.duration = 2.2
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false
      let shrink = CABasicAnimation(keyPath: "transform.scale")
      shrink.fromValue = 1.0
      shrink.toValue = 0.45
      shrink.duration = 2.2
      shrink.fillMode = .both
      shrink.isRemovedOnCompletion = false
      vLayer.add(fade, forKey: "sideEvap")
      vLayer.add(shrink, forKey: "sideShrink")
      CATransaction.commit()
    }
  }

  private func spawnEvaporatingMicroBead(in container: CALayer, at pt: CGPoint, size: CGFloat) {
    let micro = CALayer()
    micro.contents = Self.glassDropSprite
    micro.bounds = CGRect(x: 0, y: 0, width: size * 0.88, height: size * 1.12)
    micro.position = pt
    micro.opacity = 0.0
    container.addSublayer(micro)

    let lifeDur = Double.random(in: 2.0...3.4)
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak micro] in
      micro?.removeFromSuperlayer()
    }

    let alpha = CAKeyframeAnimation(keyPath: "opacity")
    alpha.values = [0.0, 0.80, 0.65, 0.0]
    alpha.keyTimes = [0.0, 0.10, 0.55, 1.0]
    alpha.duration = lifeDur
    alpha.fillMode = .both
    alpha.isRemovedOnCompletion = false

    let shrink = CABasicAnimation(keyPath: "transform.scale")
    shrink.fromValue = 1.0
    shrink.toValue = 0.42
    shrink.duration = lifeDur
    shrink.fillMode = .both
    shrink.isRemovedOnCompletion = false

    micro.add(alpha, forKey: "microAlpha")
    micro.add(shrink, forKey: "microShrink")
    CATransaction.commit()
  }

  private func stepSideBeads(dt: CGFloat) {
    guard !sideBeads.isEmpty else { return }
    let w = bounds.width
    let h = bounds.height
    let r = cardCornerRadius()
    let bottomY = max(r + 6.0, h - r)
    let offset: CGFloat = 1.2

    let movers = sideBeads.filter { $0.isMoving }
    for sb in movers {
      guard sideBeads.contains(where: { $0 === sb }) else { continue }
      let sideX: CGFloat = sb.isLeft ? -offset : (w + offset)

      let maxVy = min(155.0, 38.0 + sb.volume * 8.2)
      let accel = 40.0 + sb.volume * 5.0
      sb.vy = min(maxVy, sb.vy + accel * dt)

      // Smooth deceleration if approaching a non-bottom stopping height
      if !sb.reachesBottom {
        let distToStop = sb.stopY - sb.y
        if distToStop < 20.0 {
          let slowFactor = max(0.18, distToStop / 20.0)
          sb.vy = min(sb.vy, max(12.0, maxVy * slowFactor))
        }
      }

      let dy = sb.vy * dt
      sb.y += dy
      sb.wakeAccum += dy

      // Leave occasional tiny glistening micro-beads behind (NO sharp stripes!)
      if sb.wakeAccum > CGFloat.random(in: 24...44) {
        sb.wakeAccum = 0
        if Bool.random() {
          spawnEvaporatingMicroBead(
            in: cardFXLayer,
            at: CGPoint(x: sideX, y: sb.y - sb.visualHeight * 0.55),
            size: CGFloat.random(in: 2.2...3.5)
          )
        }
      }

      // Cumulative merging on the side border: catch & absorb any bead encountered below!
      var victims: [SideBead] = []
      for other in sideBeads where other !== sb && other.isLeft == sb.isLeft {
        let touch = (sb.visualHeight + other.visualHeight) * 0.52 + 3.0
        if abs(other.y - sb.y) < touch {
          victims.append(other)
        }
      }

      if !victims.isEmpty {
        for v in victims {
          if let idx = sideBeads.firstIndex(where: { $0 === v }) {
            sideBeads.remove(at: idx)
          }
          sb.volume += v.volume * 0.92
          let vLayer = v.layer
          let startPt = vLayer.position
          let endPt = CGPoint(x: sideX, y: sb.y)
          vLayer.opacity = 0.0
          CATransaction.begin()
          CATransaction.setCompletionBlock { [weak vLayer] in
            vLayer?.removeFromSuperlayer()
          }
          let snap = CABasicAnimation(keyPath: "position")
          snap.fromValue = NSValue(cgPoint: startPt)
          snap.toValue = NSValue(cgPoint: endPt)
          snap.duration = 0.12
          snap.fillMode = .both
          snap.isRemovedOnCompletion = false
          let fade = CABasicAnimation(keyPath: "opacity")
          fade.fromValue = 0.92
          fade.toValue = 0.0
          fade.duration = 0.12
          fade.fillMode = .both
          fade.isRemovedOnCompletion = false
          vLayer.add(snap, forKey: "sideMergePos")
          vLayer.add(fade, forKey: "sideMergeFade")
          CATransaction.commit()
        }

        // Combined heavier drop extends its travel distance (and may now reach bottom!)
        let newPlan = computeSideSlidePlan(currentY: sb.y, volume: sb.volume)
        sb.reachesBottom = sb.reachesBottom || newPlan.reachesBottom
        sb.stopY = sb.reachesBottom ? bottomY : max(sb.stopY, newPlan.stopY)

        let nsz = sb.layerSize
        CATransaction.begin()
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.16)
        sb.layer.bounds = CGRect(x: 0, y: 0, width: nsz.width, height: nsz.height)
        CATransaction.commit()

        let wobbleY = CAKeyframeAnimation(keyPath: "transform.scale.y")
        wobbleY.values = [1.0, 1.24, 0.90, 1.06, 1.0]
        wobbleY.keyTimes = [0.0, 0.28, 0.56, 0.82, 1.0]
        wobbleY.duration = 0.28
        sb.layer.add(wobbleY, forKey: "sideWobble")
      }

      // Check bottom corner arrival OR intermediate stop
      if sb.reachesBottom && sb.y >= bottomY {
        let vol = sb.volume
        let leftSide = sb.isLeft
        if let idx = sideBeads.firstIndex(where: { $0 === sb }) {
          sideBeads.remove(at: idx)
        }
        sb.layer.removeAllAnimations()
        sb.layer.removeFromSuperlayer()
        launchBottomUnderCrawlOrDetach(isLeft: leftSide, volume: vol)
      } else if !sb.reachesBottom && sb.y >= sb.stopY {
        // Light/medium drop stops clinging on the side border until another drop joins it!
        sb.y = sb.stopY
        sb.isMoving = false
        sb.vy = 0
        CATransaction.begin()
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.22)
        sb.layer.position = CGPoint(x: sideX, y: sb.y)
        sb.layer.transform = CATransform3DMakeScale(0.98, 0.92, 1.0)
        CATransaction.commit()
        trimRestingSideBeads(isLeft: sb.isLeft)
      } else {
        let stretchY = min(1.36, 1.04 + sb.vy / 260.0)
        let squeezeX = 1.0 / sqrt(stretchY)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        sb.layer.position = CGPoint(x: sideX, y: sb.y)
        sb.layer.transform = CATransform3DMakeScale(squeezeX, stretchY, 1.0)
        CATransaction.commit()
      }
    }
  }

  /// Surface-tension bottom corner behavior:
  /// - ~55% wrap all the way around the bottom rounded corner and crawl along the underside
  ///   of the card before swelling into a hanging teardrop and dripping onto the card below!
  /// - ~28% curl partway around the bottom corner and drip down.
  /// - ~17% detach right off the outer lower side and fall freely.
  private func launchBottomUnderCrawlOrDetach(isLeft: Bool, volume: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 44 else { return }

    let r = cardCornerRadius()
    let offset: CGFloat = 1.3
    let arcRadius = r + offset

    let roll = CGFloat.random(in: 0..<1)
    let modeUnderCrawl = roll < 0.55 && w > r * 2.5
    let modeCornerCurl = !modeUnderCrawl && roll < 0.83

    if !modeUnderCrawl && !modeCornerCurl {
      // Detach directly off outer side & fall freely
      let pt = CGPoint(x: isLeft ? -offset : (w + offset), y: h - r)
      detachAndFall(from: pt, isLeft: isLeft, volume: volume, isSnow: false, preferFreeFall: true)
      return
    }

    let path = UIBezierPath()
    let detachPt: CGPoint
    let crawlDur: CFTimeInterval

    if modeUnderCrawl {
      let maxCrawl = min(w * 0.40, 120.0)
      let crawlDist = CGFloat.random(in: 10.0...max(14.0, maxCrawl))
      if isLeft {
        path.move(to: CGPoint(x: -offset, y: h - r))
        path.addArc(
          withCenter: CGPoint(x: r, y: h - r),
          radius: arcRadius,
          startAngle: .pi,
          endAngle: .pi * 0.5,
          clockwise: false
        )
        detachPt = CGPoint(x: r + crawlDist, y: h + offset)
        path.addLine(to: detachPt)
      } else {
        path.move(to: CGPoint(x: w + offset, y: h - r))
        path.addArc(
          withCenter: CGPoint(x: w - r, y: h - r),
          radius: arcRadius,
          startAngle: 0,
          endAngle: .pi * 0.5,
          clockwise: true
        )
        detachPt = CGPoint(x: w - r - crawlDist, y: h + offset)
        path.addLine(to: detachPt)
      }
      crawlDur = max(0.55, min(1.25, Double(r * 1.5 + crawlDist) / 95.0))
    } else {
      if isLeft {
        let endAngle: CGFloat = .pi * 0.70
        path.move(to: CGPoint(x: -offset, y: h - r))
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
        let endAngle: CGFloat = .pi * 0.30
        path.move(to: CGPoint(x: w + offset, y: h - r))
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
      }
      crawlDur = Double.random(in: 0.32...0.48)
    }

    let c = CGFloat(pow(Double(max(0.8, volume)), 0.38))
    let base = 2.65 * c + 1.50
    let dropLayer = CALayer()
    dropLayer.contents = Self.glassDropSprite
    dropLayer.bounds = CGRect(x: 0, y: 0, width: base * 1.15, height: base * 1.15)
    dropLayer.position = detachPt
    dropLayer.opacity = 0.95
    cardFXLayer.addSublayer(dropLayer)

    activeRunners += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak dropLayer] in
      dropLayer?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeRunners > 0 { self.activeRunners -= 1 }
      // Tiny residual bead left clinging under the lip as the drop breaks free
      self.spawnEvaporatingMicroBead(
        in: self.cardFXLayer,
        at: detachPt,
        size: CGFloat.random(in: 2.6...3.8)
      )
      self.detachAndFall(
        from: detachPt,
        isLeft: isLeft,
        volume: volume * 0.84,
        isSnow: false,
        preferFreeFall: false
      )
    }

    let pos = CAKeyframeAnimation(keyPath: "position")
    pos.path = path.cgPath
    pos.duration = crawlDur
    pos.calculationMode = .paced
    pos.timingFunction = CAMediaTimingFunction(name: .easeOut)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false

    // As it slows under the bottom edge, it flattens horizontally then swells downward before dripping!
    let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
    sx.values = [0.90, 1.16, 1.18, 0.82]
    sx.keyTimes = [0.0, 0.42, 0.76, 1.0]
    sx.duration = crawlDur

    let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
    sy.values = [1.22, 0.88, 0.94, 1.44]
    sy.keyTimes = [0.0, 0.42, 0.76, 1.0]
    sy.duration = crawlDur

    dropLayer.add(pos, forKey: "underCrawl")
    dropLayer.add(sx, forKey: "underSX")
    dropLayer.add(sy, forKey: "underSY")
    CATransaction.commit()
  }

  // MARK: - Unified Background Glass-Pane Droplets (!isCardEdge)

  private func stepBackgroundGlassDrops(dt: CGFloat, eff: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 60, h > 80 else { return }

    // 1. Spawn realistic small-to-medium droplets landing across the background glass
    let rate = (1.6 + eff * 4.2) * (w / 390.0)
    let prob = min(0.65, rate * dt)
    if CGFloat.random(in: 0..<1) < prob {
      let x = CGFloat.random(in: 14...(w - 14))
      let y = CGFloat.random(in: 24...(h * 0.92))
      let tier = CGFloat.random(in: 0..<1)
      let vol: CGFloat
      if tier < 0.45 {
        vol = CGFloat.random(in: 0.30...0.85)
      } else if tier < 0.85 {
        vol = CGFloat.random(in: 0.95...2.30)
      } else {
        vol = CGFloat.random(in: 2.50...4.20)
      }
      landBackgroundGlassDrop(at: CGPoint(x: x, y: y), volume: vol * (0.85 + eff * 0.25))
    }

    // 2. Age resting drops & gently evaporate oldest tiny ones when the glass is busy
    for d in bgDrops where !d.isSliding {
      d.age += CFTimeInterval(dt)
    }

    if bgDrops.count >= Self.maxBgGlassDrops {
      if let oldest = bgDrops.filter({ !$0.isSliding && $0.volume < 3.5 }).max(by: { $0.age < $1.age }) {
        if let idx = bgDrops.firstIndex(where: { $0 === oldest }) {
          bgDrops.remove(at: idx)
        }
        let oLayer = oldest.layer
        oLayer.opacity = 0.0
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak oLayer] in
          oLayer?.removeFromSuperlayer()
        }
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0.82
        fade.toValue = 0.0
        fade.duration = 2.6
        fade.fillMode = .both
        fade.isRemovedOnCompletion = false
        let shrink = CABasicAnimation(keyPath: "transform.scale")
        shrink.fromValue = 1.0
        shrink.toValue = 0.48
        shrink.duration = 2.6
        shrink.fillMode = .both
        shrink.isRemovedOnCompletion = false
        oLayer.add(fade, forKey: "bgEvap")
        oLayer.add(shrink, forKey: "bgShrink")
        CATransaction.commit()
      }
    }

    // 3. Trigger gravity slide ONLY when a droplet has grown heavy enough from merging
    for d in bgDrops where !d.isSliding {
      if d.volume >= d.slideThreshold {
        d.isSliding = true
        d.vy = CGFloat.random(in: 14...26)
        let fullSlideVol = CGFloat.random(in: 13.0...20.0)
        if d.volume >= fullSlideVol {
          d.reachesBottom = true
          d.stopY = h + 24
        } else {
          let travel = CGFloat.random(in: 75...240) * (d.volume / fullSlideVol)
          d.reachesBottom = (d.y + travel) >= h
          d.stopY = min(h + 24, d.y + travel)
        }
      }
    }

    // 4. Advance sliding background droplets (sweeping & merging smaller drops, stopping by weight!)
    let sliders = bgDrops.filter { $0.isSliding }
    for d in sliders {
      guard bgDrops.contains(where: { $0 === d }) else { continue }
      let maxVy = min(145.0, 34.0 + d.volume * 6.5)
      d.vy = min(maxVy, d.vy + (32.0 + d.volume * 3.8) * dt)
      if !d.reachesBottom {
        let rem = d.stopY - d.y
        if rem < 28.0 {
          d.vy = min(d.vy, max(10.0, maxVy * max(0.15, rem / 28.0)))
        }
      }

      let dy = d.vy * dt
      d.y += dy
      d.wakeAccum += dy

      if d.wakeAccum > CGFloat.random(in: 30...54) {
        d.wakeAccum = 0
        if Bool.random() {
          spawnEvaporatingMicroBead(
            in: skyGlassFXLayer,
            at: CGPoint(x: d.x, y: d.y - d.visualRadius * 1.4),
            size: CGFloat.random(in: 2.2...3.4)
          )
        }
      }

      // Absorb any droplet in its path
      var eaten: [BgGlassDrop] = []
      for other in bgDrops where other !== d {
        let dx = other.x - d.x
        let dyOther = other.y - d.y
        let reach = d.visualRadius + other.visualRadius + 3.5
        if (dx * dx + dyOther * dyOther) < (reach * reach) {
          eaten.append(other)
        }
      }

      if !eaten.isEmpty {
        for v in eaten {
          if let idx = bgDrops.firstIndex(where: { $0 === v }) {
            bgDrops.remove(at: idx)
          }
          let totalVol = d.volume + v.volume * 0.90
          d.x = (d.x * d.volume + v.x * v.volume * 0.5) / max(0.01, d.volume + v.volume * 0.5)
          d.volume = totalVol
          // Extra mass extends its slide distance!
          let extraTravel = v.volume * CGFloat.random(in: 14...28)
          d.stopY = min(h + 24, d.stopY + extraTravel)
          if d.stopY >= h { d.reachesBottom = true }

          let vLayer = v.layer
          let startPt = vLayer.position
          let endPt = CGPoint(x: d.x, y: d.y)
          vLayer.opacity = 0.0
          CATransaction.begin()
          CATransaction.setCompletionBlock { [weak vLayer] in
            vLayer?.removeFromSuperlayer()
          }
          let snap = CABasicAnimation(keyPath: "position")
          snap.fromValue = NSValue(cgPoint: startPt)
          snap.toValue = NSValue(cgPoint: endPt)
          snap.duration = 0.12
          snap.fillMode = .both
          snap.isRemovedOnCompletion = false
          let fade = CABasicAnimation(keyPath: "opacity")
          fade.fromValue = 0.82
          fade.toValue = 0.0
          fade.duration = 0.12
          fade.fillMode = .both
          fade.isRemovedOnCompletion = false
          vLayer.add(snap, forKey: "bgMergePos")
          vLayer.add(fade, forKey: "bgMergeFade")
          CATransaction.commit()
        }

        let sz = d.layerSize
        CATransaction.begin()
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.16)
        d.layer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
        CATransaction.commit()
      }

      if d.y >= h + 18 {
        if let idx = bgDrops.firstIndex(where: { $0 === d }) {
          bgDrops.remove(at: idx)
        }
        d.layer.removeAllAnimations()
        d.layer.removeFromSuperlayer()
      } else if !d.reachesBottom && d.y >= d.stopY {
        d.y = d.stopY
        d.isSliding = false
        d.vy = 0
        d.age = 0
        let sz = d.layerSize
        CATransaction.begin()
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.22)
        d.layer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
        d.layer.position = CGPoint(x: d.x, y: d.y)
        CATransaction.commit()
      } else {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        d.layer.position = CGPoint(x: d.x, y: d.y)
        CATransaction.commit()
      }
    }
  }

  private func landBackgroundGlassDrop(at pt: CGPoint, volume addVol: CGFloat) {
    // Merge into nearby resting background droplet if within capture distance
    var best: BgGlassDrop?
    var bestDistSq: CGFloat = .greatestFiniteMagnitude
    for d in bgDrops where !d.isSliding {
      let dx = d.x - pt.x
      let dy = d.y - pt.y
      let distSq = dx * dx + dy * dy
      let reach = d.visualRadius + 10.0
      if distSq <= reach * reach && distSq < bestDistSq {
        bestDistSq = distSq
        best = d
      }
    }

    if let target = best {
      let totalVol = target.volume + addVol
      target.x = (target.x * target.volume + pt.x * addVol) / max(0.01, totalVol)
      target.y = (target.y * target.volume + pt.y * addVol) / max(0.01, totalVol)
      target.volume = totalVol
      target.age = 0

      // Animate joining droplet gliding into target
      let jc = CGFloat(pow(Double(max(0.25, addVol)), 0.36))
      let jb = 2.55 * jc + 1.50
      let join = CALayer()
      join.contents = Self.glassDropSprite
      join.bounds = CGRect(x: 0, y: 0, width: jb, height: jb * 1.1)
      join.position = CGPoint(x: target.x, y: target.y)
      join.opacity = 0.0
      skyGlassFXLayer.addSublayer(join)

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak join] in
        join?.removeFromSuperlayer()
      }
      let slide = CABasicAnimation(keyPath: "position")
      slide.fromValue = NSValue(cgPoint: pt)
      slide.toValue = NSValue(cgPoint: CGPoint(x: target.x, y: target.y))
      slide.duration = 0.18
      slide.timingFunction = CAMediaTimingFunction(name: .easeIn)
      slide.fillMode = .both
      slide.isRemovedOnCompletion = false
      let fade = CAKeyframeAnimation(keyPath: "opacity")
      fade.values = [0.80, 0.72, 0.0]
      fade.keyTimes = [0.0, 0.60, 1.0]
      fade.duration = 0.18
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false
      join.add(slide, forKey: "bgJoinSlide")
      join.add(fade, forKey: "bgJoinFade")
      CATransaction.commit()

      let sz = target.layerSize
      CATransaction.begin()
      CATransaction.setDisableActions(false)
      CATransaction.setAnimationDuration(0.20)
      target.layer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
      target.layer.position = CGPoint(x: target.x, y: target.y)
      CATransaction.commit()

      let wobble = CAKeyframeAnimation(keyPath: "transform.scale")
      wobble.values = [1.0, 1.18, 0.92, 1.04, 1.0]
      wobble.keyTimes = [0.0, 0.28, 0.56, 0.82, 1.0]
      wobble.duration = 0.30
      target.layer.add(wobble, forKey: "bgWobble")
      return
    }

    guard bgDrops.count < Self.maxBgGlassDrops else { return }

    let dropLayer = CALayer()
    dropLayer.contents = Self.glassDropSprite
    dropLayer.opacity = 0.80
    skyGlassFXLayer.addSublayer(dropLayer)

    let drop = BgGlassDrop(
      x: pt.x,
      y: pt.y,
      volume: addVol,
      slideThreshold: CGFloat.random(in: 8.5...15.5),
      layer: dropLayer
    )
    let sz = drop.layerSize
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    dropLayer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
    dropLayer.position = pt
    CATransaction.commit()

    let pop = CAKeyframeAnimation(keyPath: "transform.scale")
    pop.values = [0.25, 1.16, 0.94, 1.0]
    pop.keyTimes = [0.0, 0.42, 0.74, 1.0]
    pop.duration = 0.26
    let fadeIn = CABasicAnimation(keyPath: "opacity")
    fadeIn.fromValue = 0.0
    fadeIn.toValue = 0.80
    fadeIn.duration = 0.22
    dropLayer.add(pop, forKey: "bgPop")
    dropLayer.add(fadeIn, forKey: "bgFadeIn")

    bgDrops.append(drop)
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

    // 11. Unified discrete background glass-pane droplets (behind cards during rain/storm)
    skyGlassFXLayer.masksToBounds = true
    skyGlassFXLayer.isHidden = false
    layer.addSublayer(skyGlassFXLayer)

    // 12. Card-edge weather layers (active ONLY when isCardEdge == true)
    // Glossy non-uniform water patina ("patina di acqua") built only where drops accumulate & merge
    cardWaterFilmLayer.fillColor = UIColor(red: 0.80, green: 0.92, blue: 1.0, alpha: 0.24).cgColor
    cardWaterFilmLayer.strokeColor = UIColor(red: 0.94, green: 0.98, blue: 1.0, alpha: 0.42).cgColor
    cardWaterFilmLayer.lineWidth = 0.65
    cardWaterFilmLayer.shadowColor = UIColor(red: 0.04, green: 0.12, blue: 0.24, alpha: 0.28).cgColor
    cardWaterFilmLayer.shadowOffset = CGSize(width: 0, height: 1.0)
    cardWaterFilmLayer.shadowRadius = 1.6
    cardWaterFilmLayer.shadowOpacity = 1.0
    cardWaterFilmLayer.opacity = 0
    cardWaterFilmLayer.isHidden = true
    layer.addSublayer(cardWaterFilmLayer)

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

    // Container for discrete falling drops, beads, coalescing drops, side beads, under-card crawls & snow clumps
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
    skyGlassFXLayer.isHidden = hideSky

    let hideCard = !isCardEdge
    cardWaterFilmLayer.isHidden = hideCard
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

      let isRain = (targetKind == "rain" || targetKind == "storm")
      let isSnow = (targetKind == "snow")

      cardWaterFilmLayer.opacity = isRain ? 1.0 : 0.0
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

    cardWaterFilmLayer.opacity = 0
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

    // Distant atmospheric rain streaks scaled dynamically by mm/h
    // (foreground background-glass droplets run via unified discrete skyGlassFXLayer!)
    if targetKind == "storm" || targetKind == "rain" {
      let effRain = min(1.0, t + (targetKind == "storm" ? 0.25 : 0.0))
      rainEmitter.birthRate = Float(0.20 + effRain * 1.65)
      rainEmitter.velocity = Float(0.76 + effRain * 0.46)
      rainEmitter.scale = Float(0.82 + effRain * 0.28)
    } else {
      rainEmitter.birthRate = 0.0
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

    updateAccumulationTimer()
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
