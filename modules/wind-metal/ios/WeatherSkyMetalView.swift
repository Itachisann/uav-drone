import ExpoModulesCore
import QuartzCore
import UIKit

/// Single shared VSync CADisplayLink coordinator (60fps, `.common` RunLoop mode) that steps
/// all visible active card-edge weather views in one synchronized batch per frame so vertical
/// scrolling stays smooth without timer contention.
private final class WeatherDisplayLinkDriver: NSObject {
  static let shared = WeatherDisplayLinkDriver()

  private let views = NSHashTable<WeatherSkyMetalView>.weakObjects()
  private var displayLink: CADisplayLink?
  private var lastTimestamp: CFTimeInterval = 0

  func register(_ view: WeatherSkyMetalView) {
    views.add(view)
    ensureRunning()
  }

  func unregister(_ view: WeatherSkyMetalView) {
    views.remove(view)
    if views.allObjects.isEmpty {
      stop()
    }
  }

  private func ensureRunning() {
    guard displayLink == nil else { return }
    let link = CADisplayLink(target: self, selector: #selector(onFrame(_:)))
    if #available(iOS 15.0, *) {
      link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
    }
    lastTimestamp = 0
    link.add(to: .main, forMode: .common)
    displayLink = link
  }

  private func stop() {
    displayLink?.invalidate()
    displayLink = nil
    lastTimestamp = 0
  }

  @objc private func onFrame(_ link: CADisplayLink) {
    let active = views.allObjects
    if active.isEmpty {
      stop()
      return
    }
    let dt: CGFloat
    if lastTimestamp == 0 {
      dt = 1.0 / 60.0
    } else {
      dt = CGFloat(max(0.004, min(0.05, link.timestamp - lastTimestamp)))
    }
    lastTimestamp = link.timestamp

    let now = link.timestamp
    for view in active {
      view.stepFrame(dt: dt, now: now)
    }
  }
}

/// Apple Weather-style native CoreAnimation sky & border-only liquid physics renderer.
/// - Background sky (`!isCardEdge`): zero static background droplets — only active wind-driven
///   rain/snow, sky palette, clouds, fog, stars, and storm lightning on the Render Server.
/// - Card borders (`isCardEdge`): water lives strictly on card perimeters (top border,
///   rounded corners, left/right side borders, bottom hanging margin, and cascading falls
///   between cards — NEVER inside the card body). Uses photorealistic un-stretched glass
///   droplets & organic multi-lobe clusters with pure coalescence and anchored bounce animations.
public final class WeatherSkyMetalView: ExpoView {
  // MARK: - Sky Layers (active when !isCardEdge)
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

  // MARK: - Card-Border Layers (active ONLY when isCardEdge == true)
  private let cardSnowCapLayer = CAShapeLayer()
  private let cardFXLayer = CALayer()

  // Weak registry of active card-edge views for card-to-card cascade physics
  private static let cardEdgeRegistry = NSHashTable<WeatherSkyMetalView>.weakObjects()

  // MARK: - Photorealistic Border Droplet Models (Pure Coalescence, Never Stretched)

  /// Photorealistic glass droplet / coalesced cluster resting strictly on the TOP card rim.
  /// Anchored at `(x, 0.8)` (`bounds = .zero`) so every impact/merge jiggle keeps the base
  /// locked to the glass border. As small droplets coalesce into it, flanking shoulder lobes
  /// emerge organically instead of stretching a single sprite flat!
  private final class TopBorderCluster {
    var x: CGFloat
    var volume: CGFloat
    let cornerPinThreshold: CGFloat
    let leftLobeRatio: CGFloat
    let rightLobeRatio: CGFloat
    let aspectJitter: CGFloat

    let container = CALayer()
    let mainDrop = CALayer()
    let leftLobe = CALayer()
    let rightLobe = CALayer()

    init(
      x: CGFloat,
      volume: CGFloat,
      cornerPinThreshold: CGFloat,
      sprite: CGImage?
    ) {
      self.x = x
      self.volume = volume
      self.cornerPinThreshold = cornerPinThreshold
      self.leftLobeRatio = CGFloat.random(in: 0.62...0.80)
      self.rightLobeRatio = CGFloat.random(in: 0.58...0.78)
      self.aspectJitter = CGFloat.random(in: 0.94...1.08)

      container.bounds = .zero
      container.masksToBounds = false

      mainDrop.contents = sprite
      mainDrop.opacity = 0.96

      leftLobe.contents = sprite
      leftLobe.opacity = 0.0

      rightLobe.contents = sprite
      rightLobe.opacity = 0.0

      // Flanking lobes sit behind the central plump bead for seamless 3D liquid overlap
      container.addSublayer(leftLobe)
      container.addSublayer(rightLobe)
      container.addSublayer(mainDrop)
    }

    var mainDiameter: CGFloat {
      let c = CGFloat(pow(Double(min(14.0, max(0.25, volume))), 0.36))
      return min(10.8, 2.70 * c + 1.80)
    }

    // Natural un-stretched proportions (~1.28:1 max)
    var mainSize: CGSize {
      let d = mainDiameter
      return CGSize(width: d * 1.28 * aspectJitter, height: d * 0.96 / sqrt(aspectJitter))
    }

    var hasLeftLobe: Bool { volume >= 3.2 }
    var hasRightLobe: Bool { volume >= 5.0 }

    var leftLobeSize: CGSize {
      let growth = min(1.0, max(0.0, (volume - 3.0) / 5.0))
      let d = mainDiameter * leftLobeRatio * (0.65 + 0.35 * growth)
      return CGSize(width: d * 1.26, height: d * 0.94)
    }

    var rightLobeSize: CGSize {
      let growth = min(1.0, max(0.0, (volume - 4.8) / 5.5))
      let d = mainDiameter * rightLobeRatio * (0.65 + 0.35 * growth)
      return CGSize(width: d * 1.26, height: d * 0.94)
    }

    /// Total visual half-width of this bead/cluster along the top rim.
    var visualHalfWidth: CGFloat {
      let mHalf = mainSize.width * 0.33
      var leftExtent = mHalf
      var rightExtent = mHalf
      if hasLeftLobe {
        let ls = leftLobeSize
        leftExtent = max(leftExtent, mainSize.width * 0.30 + ls.width * 0.42)
      }
      if hasRightLobe {
        let rs = rightLobeSize
        rightExtent = max(rightExtent, mainSize.width * 0.30 + rs.width * 0.42)
      }
      return max(leftExtent, rightExtent)
    }

    var leftEdge: CGFloat { x - visualHalfWidth }
    var rightEdge: CGFloat { x + visualHalfWidth }

    func applyLayout(animated: Bool) {
      let ms = mainSize
      let ls = leftLobeSize
      let rs = rightLobeSize

      let leftOffsetX = -(ms.width * 0.28 + ls.width * 0.14)
      let rightOffsetX = +(ms.width * 0.28 + rs.width * 0.14)

      CATransaction.begin()
      if animated {
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.22)
      } else {
        CATransaction.setDisableActions(true)
      }

      container.position = CGPoint(x: x, y: 0.8)

      mainDrop.bounds = CGRect(x: 0, y: 0, width: ms.width, height: ms.height)
      mainDrop.position = CGPoint(x: 0, y: -ms.height * 0.37)

      leftLobe.bounds = CGRect(x: 0, y: 0, width: ls.width, height: ls.height)
      leftLobe.position = CGPoint(x: leftOffsetX, y: -ls.height * 0.37)
      leftLobe.opacity = hasLeftLobe ? Float(min(0.94, 0.50 + (volume - 3.2) * 0.22)) : 0.0

      rightLobe.bounds = CGRect(x: 0, y: 0, width: rs.width, height: rs.height)
      rightLobe.position = CGPoint(x: rightOffsetX, y: -rs.height * 0.37)
      rightLobe.opacity = hasRightLobe ? Float(min(0.94, 0.50 + (volume - 5.0) * 0.22)) : 0.0

      CATransaction.commit()
    }

    func playMergeJiggle() {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = [1.0, 1.24, 0.88, 1.07, 1.0]
      sx.keyTimes = [0.0, 0.26, 0.54, 0.80, 1.0]
      sx.duration = 0.34

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = [1.0, 0.76, 1.18, 0.94, 1.0]
      sy.keyTimes = [0.0, 0.26, 0.54, 0.80, 1.0]
      sy.duration = 0.34

      container.add(sx, forKey: "jiggleX")
      container.add(sy, forKey: "jiggleY")
    }

    func playLandingPop() {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = [0.45, 1.24, 0.90, 1.05, 1.0]
      sx.keyTimes = [0.0, 0.34, 0.62, 0.84, 1.0]
      sx.duration = 0.28

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = [1.36, 0.74, 1.12, 0.96, 1.0]
      sy.keyTimes = [0.0, 0.34, 0.62, 0.84, 1.0]
      sy.duration = 0.28

      container.add(sx, forKey: "popX")
      container.add(sy, forKey: "popY")
    }
  }

  /// Discrete drop clinging to or running down the outer LEFT or RIGHT perimeter of a card.
  /// Stops at weight-dependent heights, coalesces cumulatively with bounce animation,
  /// leaves subtle evaporating moisture trails when fast/heavy, and flows onto the bottom margin.
  private final class SideBead {
    let isLeft: Bool
    var y: CGFloat
    var volume: CGFloat
    let layer: CALayer
    var isMoving: Bool
    var vy: CGFloat
    var stopY: CGFloat
    var reachesBottom: Bool
    var lastTrailY: CGFloat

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
      self.lastTrailY = y
    }

    var baseSize: CGFloat {
      let c = CGFloat(pow(Double(max(0.35, volume)), 0.36))
      return min(13.5, 2.75 * c + 1.55)
    }

    var layerSize: CGSize {
      let b = baseSize
      return CGSize(width: b * 0.96, height: b * 1.32)
    }

    var visualHeight: CGFloat {
      return layerSize.height * 0.78
    }
  }

  /// Photorealistic hanging pendant teardrop accumulating along the BOTTOM margin of a card
  /// via surface tension. Anchored at `(x, h - 0.5)` so it swells and wobbles downward organically
  /// with each arriving drop until mass exceeds `criticalMass`, then detaches onto cards below!
  private final class BottomPendantDrop {
    var x: CGFloat
    var volume: CGFloat
    let criticalMass: CGFloat
    let lobeSide: CGFloat // -1 or +1 for natural asymmetry when coalescing

    let container = CALayer()
    let mainDrop = CALayer()
    let sideLobe = CALayer()

    init(x: CGFloat, volume: CGFloat, criticalMass: CGFloat, sprite: CGImage?) {
      self.x = x
      self.volume = volume
      self.criticalMass = criticalMass
      self.lobeSide = Bool.random() ? 1.0 : -1.0

      container.bounds = .zero
      container.masksToBounds = false

      mainDrop.contents = sprite
      mainDrop.opacity = 0.96

      sideLobe.contents = sprite
      sideLobe.opacity = 0.0

      container.addSublayer(sideLobe)
      container.addSublayer(mainDrop)
    }

    var bulgeRatio: CGFloat {
      return min(1.0, volume / max(1.0, criticalMass))
    }

    var mainDiameter: CGFloat {
      let c = CGFloat(pow(Double(min(12.0, max(0.35, volume))), 0.36))
      return min(11.0, 2.75 * c + 1.75)
    }

    // Natural plump hanging teardrop (swells downward slightly as it nears critical detachment mass)
    var mainSize: CGSize {
      let d = mainDiameter
      let w = d * (1.06 - bulgeRatio * 0.14)
      let h = d * (1.02 + bulgeRatio * 0.30)
      return CGSize(width: w, height: h)
    }

    var visualHalfWidth: CGFloat {
      return mainSize.width * 0.36 + (volume >= 3.2 ? mainDiameter * 0.24 : 0)
    }

    var pendantBottomOffset: CGFloat {
      return mainSize.height * 0.72
    }

    func applyLayout(cardHeight: CGFloat, animated: Bool) {
      let ms = mainSize
      let lsW = mainDiameter * 0.78
      let lsH = mainDiameter * 0.70

      CATransaction.begin()
      if animated {
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.22)
      } else {
        CATransaction.setDisableActions(true)
      }

      container.position = CGPoint(x: x, y: cardHeight - 0.5)

      mainDrop.bounds = CGRect(x: 0, y: 0, width: ms.width, height: ms.height)
      mainDrop.position = CGPoint(x: 0, y: +ms.height * 0.38)

      sideLobe.bounds = CGRect(x: 0, y: 0, width: lsW, height: lsH)
      sideLobe.position = CGPoint(x: lobeSide * (ms.width * 0.28 + lsW * 0.12), y: +lsH * 0.34)
      sideLobe.opacity = volume >= 3.2 ? Float(min(0.88, 0.45 + (volume - 3.2) * 0.20)) : 0.0

      CATransaction.commit()
    }

    func playSwellWobble() {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = [1.0, 0.84, 1.14, 0.95, 1.0]
      sx.keyTimes = [0.0, 0.26, 0.54, 0.80, 1.0]
      sx.duration = 0.34

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = [1.0, 1.28, 0.86, 1.08, 1.0]
      sy.keyTimes = [0.0, 0.26, 0.54, 0.80, 1.0]
      sy.duration = 0.34

      container.add(sx, forKey: "pendSX")
      container.add(sy, forKey: "pendSY")
    }
  }

  // MARK: - Simulation Limits & State
  private static let snowBinCount = 40
  private static let maxTopClusters = 14
  private static let maxSideBeadsPerSide = 5
  private static let maxBottomDrops = 7
  private static let maxActiveRollovers = 3

  private var topClusters: [TopBorderCluster] = []
  private var sideBeads: [SideBead] = []
  private var bottomDrops: [BottomPendantDrop] = []

  private var cornerCooldownLeft: CFTimeInterval = 0
  private var cornerCooldownRight: CFTimeInterval = 0
  private var bottomDetachCooldown: CFTimeInterval = 0

  private var snowBins: [CGFloat] = Array(repeating: 0, count: WeatherSkyMetalView.snowBinCount)
  private var snowBinBias: [CGFloat] = []
  private var snowSettleAccum: CFTimeInterval = 0

  private var cardSpawnRateScale: CGFloat = 1.0
  private var cardHotspots: [CGFloat] = [0.18, 0.82]
  private var cardTilt: CGFloat = 0.0

  private var activeIncoming: Int = 0
  private var activeRollovers: Int = 0
  private var lastAccumKind: String = ""
  private var simGeneration: Int = 0

  // Weather & real wind props
  private var targetKind: String = "clear"
  private var targetDayAmount: CGFloat = 0.0
  private var targetTwilightAmount: CGFloat = 0.0
  private var targetIntensity: CGFloat = 0.55
  private var targetWindX: CGFloat = -0.15
  private var targetGustFactor: CGFloat = 0.15
  private var isCardEdge: Bool = false
  private var isExternallyPaused: Bool = false
  private var hasLaidOutBounds: Bool = false
  private var isRegisteredInDriver: Bool = false

  // Cached procedural sprites (created once, shared across instances)
  private static let snowSprite: CGImage? = makeRadialSprite(size: 16, innerAlpha: 1.0, falloffPower: 1.8)
  private static let starSprite: CGImage? = makeRadialSprite(size: 8, innerAlpha: 1.0, falloffPower: 2.2)
  private static let cloudSprite: CGImage? = makeRadialSprite(size: 128, innerAlpha: 0.34, falloffPower: 2.1)
  private static let haloSprite: CGImage? = makeRadialSprite(size: 256, innerAlpha: 0.55, falloffPower: 2.6)
  private static let rainSprite: CGImage? = makeRainStreakSprite(width: 4, height: 52)
  private static let glassDropSprite: CGImage? = makeGlassDropSprite(size: 64)

  // MARK: - Init & Lifecycle

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)

    isOpaque = false
    clipsToBounds = true
    isUserInteractionEnabled = false
    backgroundColor = .clear

    // Unique per-card non-uniform border hotspots (1, 2, or 3 localized clusters per card)
    cardSpawnRateScale = CGFloat.random(in: 0.74...1.30)
    let hotspotCount = Int.random(in: 1...3)
    if hotspotCount == 1 {
      let onLeft = Bool.random()
      cardHotspots = [onLeft ? CGFloat.random(in: 0.06...0.28) : CGFloat.random(in: 0.72...0.94)]
    } else if hotspotCount == 2 {
      cardHotspots = [CGFloat.random(in: 0.06...0.36), CGFloat.random(in: 0.64...0.94)]
    } else {
      cardHotspots = [
        CGFloat.random(in: 0.06...0.24),
        CGFloat.random(in: 0.38...0.62),
        CGFloat.random(in: 0.76...0.94),
      ]
    }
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
    WeatherDisplayLinkDriver.shared.unregister(self)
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

    starsEmitter.frame = b
    starsEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.30)
    starsEmitter.emitterSize = CGSize(width: b.width, height: b.height * 0.60)

    cloudsEmitter.frame = b
    cloudsEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.25)
    cloudsEmitter.emitterSize = CGSize(width: b.width * 1.3, height: b.height * 0.40)

    fogEmitter.frame = b
    fogEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: b.height * 0.52)
    fogEmitter.emitterSize = CGSize(width: b.width * 1.3, height: b.height * 0.85)

    // Generous horizontal overscan so wind-slanted rain covers full width
    rainEmitter.frame = b
    rainEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: -24)
    rainEmitter.emitterSize = CGSize(width: b.width * 1.65, height: 1)

    snowEmitter.frame = b
    snowEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: -14)
    snowEmitter.emitterSize = CGSize(width: b.width * 1.50, height: 1)

    // Card-border layers
    let r = cardCornerRadius()
    cardSnowCapLayer.frame = b
    cardFXLayer.frame = b

    if isCardEdge {
      let range = cardTopRange()
      for cl in topClusters {
        cl.x = max(range.leftX, min(range.rightX, cl.x))
        cl.applyLayout(animated: false)
      }
      for sb in sideBeads {
        let sx: CGFloat = sb.isLeft ? -1.1 : (b.width + 1.1)
        sb.y = max(r, min(max(r, b.height - r), sb.y))
        sb.layer.position = CGPoint(x: sx, y: sb.y)
      }
      for bd in bottomDrops {
        bd.x = max(range.leftX, min(range.rightX, bd.x))
        bd.applyLayout(cardHeight: b.height, animated: false)
      }
      if targetKind == "snow" {
        rebuildSnowPath(animated: false)
      }
    }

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

  // MARK: - Expo Props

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

  func setWindX(_ value: Double) {
    let clamped = CGFloat(max(-1.0, min(1.0, value)))
    guard abs(clamped - targetWindX) > 0.01 else { return }
    targetWindX = clamped
    if !isCardEdge {
      applyWindToSkyEmitters()
    }
  }

  func setGustFactor(_ value: Double) {
    let clamped = CGFloat(max(0.0, min(1.0, value)))
    guard abs(clamped - targetGustFactor) > 0.01 else { return }
    targetGustFactor = clamped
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
    updateSimulationDriver()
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
    updateSimulationDriver()
  }

  private func updateSimulationDriver() {
    let isRain = (targetKind == "rain" || targetKind == "storm")
    let isSnow = (targetKind == "snow")
    let activePrecip = isRain || isSnow
    let precipFamily = isSnow ? "snow" : (isRain ? "rain" : "")

    if precipFamily != lastAccumKind {
      lastAccumKind = precipFamily
      resetAccumulation()
    }

    // Background sky runs pure CoreAnimation emitters (0% CPU, zero static drops).
    // Active visible card-border overlays share a single 60fps VSync CADisplayLink.
    let shouldRun = isCardEdge && activePrecip && !isExternallyPaused && window != nil
    if shouldRun && !isRegisteredInDriver {
      isRegisteredInDriver = true
      WeatherDisplayLinkDriver.shared.register(self)
    } else if !shouldRun && isRegisteredInDriver {
      isRegisteredInDriver = false
      WeatherDisplayLinkDriver.shared.unregister(self)
    }
  }

  // MARK: - Geometry & Wind Helpers

  private func cardCornerRadius() -> CGFloat {
    return min(22.0, min(bounds.width, bounds.height) * 0.44)
  }

  private func cardTopRange() -> (leftX: CGFloat, rightX: CGFloat) {
    let r = cardCornerRadius()
    let inset = max(12.0, r * 0.65)
    let leftX = inset
    let rightX = max(leftX + 12.0, bounds.width - inset)
    return (leftX, rightX)
  }

  private func currentWindLateral(at now: CFTimeInterval) -> CGFloat {
    let gustWave = CGFloat(sin(now * 1.45) * 0.55 + sin(now * 3.10 + 1.2) * 0.45)
    let gustBoost = targetGustFactor * max(0.0, gustWave) * 0.45
    return max(-1.25, min(1.25, targetWindX * (1.0 + gustBoost)))
  }

  private func sampleNonUniformTopX() -> CGFloat {
    let range = cardTopRange()
    let span = range.rightX - range.leftX
    let u: CGFloat
    if !cardHotspots.isEmpty && CGFloat.random(in: 0..<1) < 0.72 {
      let center = cardHotspots[Int.random(in: 0..<cardHotspots.count)]
      let spread = (CGFloat.random(in: -1...1) + CGFloat.random(in: -1...1)) * 0.085
      u = max(0.02, min(0.98, center + spread))
    } else {
      u = CGFloat.random(in: 0.02...0.98)
    }
    return range.leftX + u * span
  }

  private func resetAccumulation() {
    simGeneration += 1
    activeIncoming = 0
    activeRollovers = 0
    snowSettleAccum = 0
    cornerCooldownLeft = 0
    cornerCooldownRight = 0
    bottomDetachCooldown = 0

    for cl in topClusters {
      cl.container.removeAllAnimations()
      cl.container.removeFromSuperlayer()
    }
    topClusters.removeAll()

    for sb in sideBeads {
      sb.layer.removeAllAnimations()
      sb.layer.removeFromSuperlayer()
    }
    sideBeads.removeAll()

    for bd in bottomDrops {
      bd.container.removeAllAnimations()
      bd.container.removeFromSuperlayer()
    }
    bottomDrops.removeAll()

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
    CATransaction.commit()
  }

  // MARK: - Synchronized 60fps Frame Step (Border-Only Physics)

  fileprivate func stepFrame(dt: CGFloat, now: CFTimeInterval) {
    guard isCardEdge, bounds.width > 48, bounds.height > 32, let win = window else { return }

    let winFrame = convert(bounds, to: win)
    let isNearViewport = winFrame.intersects(win.bounds.insetBy(dx: 0, dy: -160))

    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))
    let effPow = CGFloat(pow(Double(eff), 1.30))
    let windLat = currentWindLateral(at: now)

    if targetKind == "snow" {
      if isNearViewport {
        let rate = (0.16 + effPow * 3.40) * (bounds.width / 340.0) * cardSpawnRateScale
        let prob = min(0.45, rate * dt)
        if activeIncoming < 10 && CGFloat.random(in: 0..<1) < prob {
          spawnIncomingSnowflake(eff: eff, windLat: windLat)
        }
      }
      snowSettleAccum += CFTimeInterval(dt)
      if snowSettleAccum >= 0.45 {
        snowSettleAccum = 0
        stepSnowSettleAndClumps(eff: eff, windLat: windLat)
      }
      return
    }

    // Rain / Storm — strictly border-only (zero drops inside card body!)
    if isNearViewport {
      let rate = (0.24 + effPow * 4.50) * (bounds.width / 340.0) * cardSpawnRateScale
      let prob = min(0.55, rate * dt)
      if activeIncoming < 6 && CGFloat.random(in: 0..<1) < prob {
        spawnSmallIncomingTopDrop(eff: eff, windLat: windLat)
      }
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    stepTopCornerEquilibrium(dt: dt, eff: eff, windLat: windLat)
    stepSideBeads(dt: dt)
    stepBottomMarginEquilibrium(dt: dt, eff: eff, windLat: windLat)
    CATransaction.commit()
  }

  // MARK: - Small Incoming Top-Border Drops (Pure Coalescence)

  private func spawnSmallIncomingTopDrop(eff: CGFloat, windLat: CGFloat) {
    let landX = sampleNonUniformTopX()
    let startH = CGFloat.random(in: 36...76)
    let slantPerPt = windLat * 0.34
    let startPt = CGPoint(x: landX - slantPerPt * startH, y: -startH)

    // Strictly small incoming glass droplets! Larger beads/clusters form ONLY via coalescence.
    let dropVol = CGFloat.random(in: 0.34...1.10) * (0.82 + eff * 0.28)
    let sz = 2.6 * CGFloat(pow(Double(dropVol), 0.36)) + 2.2
    let endPt = CGPoint(x: landX, y: 0.8 - sz * 0.38)
    let fallDur = max(0.24, Double.random(in: 0.34...0.50) - Double(eff) * 0.07)

    let drop = CALayer()
    drop.contents = Self.glassDropSprite
    drop.bounds = CGRect(x: 0, y: 0, width: sz * 0.94, height: sz * 1.18)
    drop.position = endPt
    drop.opacity = 0.0
    cardFXLayer.addSublayer(drop)

    activeIncoming += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak drop] in
      drop?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeIncoming > 0 { self.activeIncoming -= 1 }
      self.landSmallTopDrop(at: landX, volume: dropVol, fromCascade: false)
    }

    let pos = CABasicAnimation(keyPath: "position")
    pos.fromValue = NSValue(cgPoint: startPt)
    pos.toValue = NSValue(cgPoint: endPt)
    pos.duration = fallDur
    pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false

    let alpha = CAKeyframeAnimation(keyPath: "opacity")
    alpha.values = [0.0, 0.78, 0.94]
    alpha.keyTimes = [0.0, 0.35, 1.0]
    alpha.duration = fallDur
    alpha.fillMode = .forwards
    alpha.isRemovedOnCompletion = false

    drop.add(pos, forKey: "inFall")
    drop.add(alpha, forKey: "inFade")
    CATransaction.commit()
  }

  private func spawnMicroSplash(at pt: CGPoint, intensity: CGFloat, isSnow: Bool = false) {
    let count = intensity > 1.2 ? 3 : 2
    for _ in 0..<count {
      let dot = CALayer()
      let sz = isSnow ? CGFloat.random(in: 2.0...3.4) : CGFloat.random(in: 2.2...3.6)
      dot.contents = isSnow ? Self.snowSprite : Self.glassDropSprite
      dot.bounds = CGRect(x: 0, y: 0, width: sz, height: sz)
      dot.position = pt
      dot.opacity = 0.0
      cardFXLayer.addSublayer(dot)

      let dx = CGFloat.random(in: -8.5...8.5) * intensity
      let peakY = pt.y - CGFloat.random(in: 4.5...10.0) * intensity
      let dur = Double.random(in: 0.16...0.26)

      let path = UIBezierPath()
      path.move(to: pt)
      path.addQuadCurve(
        to: CGPoint(x: pt.x + dx, y: pt.y + 0.5),
        controlPoint: CGPoint(x: pt.x + dx * 0.5, y: peakY)
      )

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak dot] in
        dot?.removeFromSuperlayer()
      }
      let pos = CAKeyframeAnimation(keyPath: "position")
      pos.path = path.cgPath
      pos.duration = dur
      pos.timingFunction = CAMediaTimingFunction(name: .easeOut)
      pos.fillMode = .both
      pos.isRemovedOnCompletion = false

      let op = CAKeyframeAnimation(keyPath: "opacity")
      op.values = [0.76, 0.56, 0.0]
      op.keyTimes = [0.0, 0.45, 1.0]
      op.duration = dur
      op.fillMode = .both
      op.isRemovedOnCompletion = false

      dot.add(pos, forKey: "spArc")
      dot.add(op, forKey: "spFade")
      CATransaction.commit()
    }
  }

  private func animateQuickMergeBead(from startPt: CGPoint, to endPt: CGPoint, size: CGFloat) {
    let join = CALayer()
    join.contents = Self.glassDropSprite
    join.bounds = CGRect(x: 0, y: 0, width: size * 1.15, height: size * 0.96)
    join.position = endPt
    join.opacity = 0.0
    cardFXLayer.addSublayer(join)

    let dur: CFTimeInterval = 0.18
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak join] in
      join?.removeFromSuperlayer()
    }
    let slide = CABasicAnimation(keyPath: "position")
    slide.fromValue = NSValue(cgPoint: startPt)
    slide.toValue = NSValue(cgPoint: endPt)
    slide.duration = dur
    slide.timingFunction = CAMediaTimingFunction(name: .easeIn)
    slide.fillMode = .both
    slide.isRemovedOnCompletion = false

    let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
    sx.values = [0.92, 1.28, 0.48]
    sx.keyTimes = [0.0, 0.55, 1.0]
    sx.duration = dur

    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = [0.92, 0.82, 0.0]
    fade.keyTimes = [0.0, 0.62, 1.0]
    fade.duration = dur
    fade.fillMode = .both
    fade.isRemovedOnCompletion = false

    join.add(slide, forKey: "mSlide")
    join.add(sx, forKey: "mStretch")
    join.add(fade, forKey: "mFade")
    CATransaction.commit()
  }

  // MARK: - Top Border Pure Coalescence & Animated Cluster Wobble

  private func landSmallTopDrop(at rawX: CGFloat, volume addVol: CGFloat, fromCascade: Bool) {
    guard isCardEdge, bounds.width > 48 else { return }
    let range = cardTopRange()
    let x = max(range.leftX, min(range.rightX, rawX))

    if fromCascade || addVol >= 1.25 {
      spawnMicroSplash(at: CGPoint(x: x, y: 0.2), intensity: fromCascade ? 1.28 : 0.82, isSnow: false)
    }

    var best: TopBorderCluster?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    let extraReach: CGFloat = fromCascade ? 9.5 : 5.5
    for cl in topClusters {
      let dist = abs(cl.x - x)
      let capture = cl.visualHalfWidth + extraReach
      if dist <= capture && dist < bestDist {
        bestDist = dist
        best = cl
      }
    }

    if best == nil && topClusters.count >= Self.maxTopClusters {
      for cl in topClusters {
        let dist = abs(cl.x - x)
        if dist < 34.0 && dist < bestDist {
          bestDist = dist
          best = cl
        }
      }
    }

    if let target = best {
      let totalVol = min(22.0, target.volume + addVol)
      let newX = (target.x * target.volume + x * addVol) / max(0.01, target.volume + addVol)
      target.x = max(range.leftX, min(range.rightX, newX))
      target.volume = totalVol

      let dropSize = 2.6 * CGFloat(pow(Double(min(4.0, max(0.25, addVol))), 0.36)) + 2.2
      if abs(target.x - x) > 1.4 {
        animateQuickMergeBead(
          from: CGPoint(x: x, y: -dropSize * 0.36),
          to: CGPoint(x: target.x, y: -target.mainSize.height * 0.37),
          size: dropSize
        )
      }

      // Smooth animated growth + anchored surface-tension wobble on every single drop that joins!
      target.applyLayout(animated: true)
      target.playMergeJiggle()

      let merged = coalesceTouchingTopClusters(around: target)
      evaluateTopCornerEquilibrium(merged)
    } else if topClusters.count < Self.maxTopClusters {
      let cl = TopBorderCluster(
        x: x,
        volume: addVol,
        cornerPinThreshold: CGFloat.random(in: 4.5...8.5),
        sprite: Self.glassDropSprite
      )
      cardFXLayer.addSublayer(cl.container)
      cl.applyLayout(animated: false)
      cl.playLandingPop()
      topClusters.append(cl)

      let merged = coalesceTouchingTopClusters(around: cl)
      evaluateTopCornerEquilibrium(merged)
    }
  }

  @discardableResult
  private func coalesceTouchingTopClusters(around seed: TopBorderCluster) -> TopBorderCluster {
    let range = cardTopRange()
    var current = seed

    while true {
      var matchIdx: Int?
      for (idx, other) in topClusters.enumerated() {
        if other === current { continue }
        let touch = (current.visualHalfWidth + other.visualHalfWidth) * 0.90 + 2.2
        if abs(other.x - current.x) < touch {
          matchIdx = idx
          break
        }
      }
      guard let idx = matchIdx else { break }

      let other = topClusters[idx]
      let survivor = other.volume > current.volume ? other : current
      let absorbed = survivor === other ? current : other

      if let rIdx = topClusters.firstIndex(where: { $0 === absorbed }) {
        topClusters.remove(at: rIdx)
      }

      let combined = min(22.0, survivor.volume + absorbed.volume)
      let weightedX = (survivor.x * survivor.volume + absorbed.x * absorbed.volume) / max(0.01, survivor.volume + absorbed.volume)
      survivor.x = max(range.leftX, min(range.rightX, weightedX))
      survivor.volume = combined

      // Animate the absorbed cluster visibly gliding across the rim into the survivor!
      let absContainer = absorbed.container
      let startPt = absContainer.position
      let endPt = CGPoint(x: survivor.x, y: 0.8)
      absContainer.opacity = 0.0
      let dur: CFTimeInterval = 0.22

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak absContainer] in
        absContainer?.removeFromSuperlayer()
      }
      let slide = CABasicAnimation(keyPath: "position")
      slide.fromValue = NSValue(cgPoint: startPt)
      slide.toValue = NSValue(cgPoint: endPt)
      slide.duration = dur
      slide.timingFunction = CAMediaTimingFunction(name: .easeIn)
      slide.fillMode = .both
      slide.isRemovedOnCompletion = false

      let fade = CAKeyframeAnimation(keyPath: "opacity")
      fade.values = [0.95, 0.84, 0.0]
      fade.keyTimes = [0.0, 0.60, 1.0]
      fade.duration = dur
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false

      absContainer.add(slide, forKey: "clSlide")
      absContainer.add(fade, forKey: "clFade")
      CATransaction.commit()

      survivor.applyLayout(animated: true)
      survivor.playMergeJiggle()
      current = survivor
    }

    return current
  }

  private func evaluateTopCornerEquilibrium(_ cl: TopBorderCluster) {
    guard bounds.width > 48, bounds.height > 44, activeRollovers < Self.maxActiveRollovers else { return }
    let range = cardTopRange()

    if cornerCooldownLeft <= 0 && cl.leftEdge <= range.leftX + 16.0 && cl.volume >= cl.cornerPinThreshold {
      releaseTopCornerSlug(from: cl, isLeft: true)
    } else if cornerCooldownRight <= 0 && cl.rightEdge >= range.rightX - 16.0 && cl.volume >= cl.cornerPinThreshold {
      releaseTopCornerSlug(from: cl, isLeft: false)
    }
  }

  private func releaseTopCornerSlug(from cl: TopBorderCluster, isLeft: Bool) {
    let range = cardTopRange()
    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))
    let minCd = max(0.55, 1.75 - Double(eff) * 1.10)
    let maxCd = max(1.15, 2.95 - Double(eff) * 1.65)

    let releaseVol = min(10.0, max(2.8, cl.volume * CGFloat.random(in: 0.42...0.60)))
    let remaining = cl.volume - releaseVol
    if remaining < 0.85 {
      if let idx = topClusters.firstIndex(where: { $0 === cl }) {
        topClusters.remove(at: idx)
      }
      cl.container.removeAllAnimations()
      cl.container.removeFromSuperlayer()
    } else {
      // Scorporazione: remaining bead recoils slightly inward with elastic wobble
      cl.volume = remaining
      cl.x = isLeft ? min(range.rightX, cl.x + 3.5) : max(range.leftX, cl.x - 3.5)
      cl.applyLayout(animated: true)
      cl.playMergeJiggle()
    }

    if isLeft {
      cornerCooldownLeft = Double.random(in: minCd...maxCd)
    } else {
      cornerCooldownRight = Double.random(in: minCd...maxCd)
    }
    launchTopCornerRollover(isLeft: isLeft, volume: releaseVol)
  }

  private func stepTopCornerEquilibrium(dt: CGFloat, eff: CGFloat, windLat: CGFloat) {
    if cornerCooldownLeft > 0 { cornerCooldownLeft = max(0, cornerCooldownLeft - CFTimeInterval(dt)) }
    if cornerCooldownRight > 0 { cornerCooldownRight = max(0, cornerCooldownRight - CFTimeInterval(dt)) }

    guard !topClusters.isEmpty else { return }
    let range = cardTopRange()
    let midX = (range.leftX + range.rightX) * 0.5
    let snapshot = topClusters
    for cl in snapshot {
      guard topClusters.contains(where: { $0 === cl }) else { continue }

      // Heavy coalesced clusters slowly creep along the rim toward an edge under wind + micro-tilt
      if cl.volume >= 8.5 {
        let dirBias = windLat * 0.65 + cardTilt * 0.55 + (cl.x < midX ? -0.35 : 0.35)
        let creepDir: CGFloat = dirBias >= 0 ? 1.0 : -1.0
        let creepSpeed = min(7.5, (1.4 + (cl.volume - 8.5) * 0.48) * (0.75 + eff * 0.45))
        cl.x = max(range.leftX, min(range.rightX, cl.x + creepDir * creepSpeed * dt))
        cl.container.position = CGPoint(x: cl.x, y: 0.8)
        let merged = coalesceTouchingTopClusters(around: cl)
        evaluateTopCornerEquilibrium(merged)
      } else {
        evaluateTopCornerEquilibrium(cl)
      }
    }
  }

  // MARK: - Side Perimeter Physics & Evaporating Residual Moisture Trails

  private func spawnEvaporatingMoistureSegment(from p0: CGPoint, to p1: CGPoint, width: CGFloat) {
    let seg = CAShapeLayer()
    let path = UIBezierPath()
    path.move(to: p0)
    path.addLine(to: p1)
    seg.path = path.cgPath
    seg.fillColor = nil
    seg.strokeColor = UIColor(red: 0.86, green: 0.95, blue: 1.0, alpha: 0.14).cgColor
    seg.lineWidth = width
    seg.lineCap = .round
    seg.opacity = 0.0
    cardFXLayer.addSublayer(seg)

    let dur = Double.random(in: 1.8...2.9)
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak seg] in
      seg?.removeFromSuperlayer()
    }
    let fade = CABasicAnimation(keyPath: "opacity")
    fade.fromValue = 1.0
    fade.toValue = 0.0
    fade.duration = dur
    fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
    fade.fillMode = .both
    fade.isRemovedOnCompletion = false
    seg.add(fade, forKey: "moistEvap")
    CATransaction.commit()
  }

  private func launchTopCornerRollover(isLeft: Bool, volume: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 44 else { return }

    let r = cardCornerRadius()
    let offset: CGFloat = 1.1
    let arcRadius = r + offset

    let path = UIBezierPath()
    let endPt: CGPoint
    if isLeft {
      path.move(to: CGPoint(x: r + 2.5, y: -offset))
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
      path.move(to: CGPoint(x: w - r - 2.5, y: -offset))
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

    let c = CGFloat(pow(Double(max(0.4, volume)), 0.36))
    let base = min(13.0, 2.75 * c + 1.55)
    let rollLayer = CALayer()
    rollLayer.contents = Self.glassDropSprite
    rollLayer.bounds = CGRect(x: 0, y: 0, width: base * 0.96, height: base * 1.30)
    rollLayer.position = endPt
    rollLayer.opacity = 0.95
    cardFXLayer.addSublayer(rollLayer)

    let rollDur: CFTimeInterval = max(0.26, min(0.44, 0.42 - Double(min(volume, 12.0)) * 0.01))
    activeRollovers += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak rollLayer] in
      rollLayer?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeRollovers > 0 { self.activeRollovers -= 1 }
      self.spawnSideBead(isLeft: isLeft, startY: r, volume: volume)
    }

    let pos = CAKeyframeAnimation(keyPath: "position")
    pos.path = path.cgPath
    pos.duration = rollDur
    pos.calculationMode = .paced
    pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false
    rollLayer.add(pos, forKey: "topCornerRoll")
    CATransaction.commit()
  }

  private func computeSideSlidePlan(currentY: CGFloat, volume: CGFloat) -> (stopY: CGFloat, reachesBottom: Bool) {
    let r = cardCornerRadius()
    let bottomY = max(r + 6.0, bounds.height - r)
    let remaining = max(0.0, bottomY - currentY)
    let fullRunVol = CGFloat.random(in: 5.5...9.5)
    if volume >= fullRunVol || remaining < 12.0 {
      return (bottomY, true)
    }
    let ratio = min(0.88, max(0.20, (volume / fullRunVol) * CGFloat.random(in: 0.72...1.08)))
    let targetY = min(bottomY - 4.0, currentY + remaining * ratio)
    return (targetY, false)
  }

  private func spawnSideBead(isLeft: Bool, startY: CGFloat, volume: CGFloat) {
    guard isCardEdge, bounds.width > 48, bounds.height > 44 else { return }
    let offset: CGFloat = 1.1
    let sideX: CGFloat = isLeft ? -offset : (bounds.width + offset)
    let plan = computeSideSlidePlan(currentY: startY, volume: volume)

    let beadLayer = CALayer()
    beadLayer.contents = Self.glassDropSprite
    beadLayer.opacity = 0.94
    cardFXLayer.addSublayer(beadLayer)

    let sb = SideBead(
      isLeft: isLeft,
      y: startY,
      volume: volume,
      layer: beadLayer,
      isMoving: true,
      vy: 26.0 + min(42.0, volume * 4.5),
      stopY: plan.stopY,
      reachesBottom: plan.reachesBottom
    )
    let sz = sb.layerSize
    beadLayer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
    beadLayer.position = CGPoint(x: sideX, y: sb.y)

    sideBeads.append(sb)
    trimRestingSideBeads(isLeft: isLeft)
  }

  private func trimRestingSideBeads(isLeft: Bool) {
    let resting = sideBeads.filter { $0.isLeft == isLeft && !$0.isMoving }
    guard resting.count > Self.maxSideBeadsPerSide else { return }
    if let victim = resting.min(by: { $0.volume < $1.volume }) {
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
      fade.fromValue = 0.90
      fade.toValue = 0.0
      fade.duration = 2.0
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false
      vLayer.add(fade, forKey: "sideEvap")
      CATransaction.commit()
    }
  }

  private func stepSideBeads(dt: CGFloat) {
    guard !sideBeads.isEmpty else { return }
    let w = bounds.width
    let h = bounds.height
    let r = cardCornerRadius()
    let bottomY = max(r + 6.0, h - r)
    let offset: CGFloat = 1.1

    let movers = sideBeads.filter { $0.isMoving }
    for sb in movers {
      guard sideBeads.contains(where: { $0 === sb }) else { continue }
      let sideX: CGFloat = sb.isLeft ? -offset : (w + offset)

      let maxVy = min(155.0, 38.0 + sb.volume * 9.5)
      let accel = 38.0 + sb.volume * 6.0
      sb.vy = min(maxVy, sb.vy + accel * dt)

      if !sb.reachesBottom {
        let distToStop = sb.stopY - sb.y
        if distToStop < 20.0 {
          sb.vy = min(sb.vy, max(12.0, maxVy * max(0.18, distToStop / 20.0)))
        }
      }

      sb.y += sb.vy * dt

      // Residual evaporating moisture trail behind rapid heavy side slides
      if sb.y - sb.lastTrailY >= 14.0 && sb.vy > 52.0 && sb.volume >= 3.0 {
        spawnEvaporatingMoistureSegment(
          from: CGPoint(x: sideX, y: sb.lastTrailY),
          to: CGPoint(x: sideX, y: sb.y),
          width: 0.95
        )
        sb.lastTrailY = sb.y
      }

      // Cumulative merging along the side perimeter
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
          animateQuickMergeBead(
            from: CGPoint(x: sideX, y: v.y),
            to: CGPoint(x: sideX, y: sb.y),
            size: v.baseSize
          )
          v.layer.removeAllAnimations()
          v.layer.removeFromSuperlayer()
        }
        let newPlan = computeSideSlidePlan(currentY: sb.y, volume: sb.volume)
        sb.reachesBottom = sb.reachesBottom || newPlan.reachesBottom
        sb.stopY = sb.reachesBottom ? bottomY : max(sb.stopY, newPlan.stopY)

        let nsz = sb.layerSize
        sb.layer.bounds = CGRect(x: 0, y: 0, width: nsz.width, height: nsz.height)

        let wobble = CAKeyframeAnimation(keyPath: "transform.scale.y")
        wobble.values = [1.0, 1.24, 0.90, 1.06, 1.0]
        wobble.keyTimes = [0.0, 0.28, 0.56, 0.82, 1.0]
        wobble.duration = 0.28
        sb.layer.add(wobble, forKey: "sideWobble")
      }

      if sb.reachesBottom && sb.y >= bottomY {
        let vol = sb.volume
        let leftSide = sb.isLeft
        if let idx = sideBeads.firstIndex(where: { $0 === sb }) {
          sideBeads.remove(at: idx)
        }
        sb.layer.removeAllAnimations()
        sb.layer.removeFromSuperlayer()
        launchBottomCornerFeed(isLeft: leftSide, volume: vol)
      } else if !sb.reachesBottom && sb.y >= sb.stopY {
        sb.y = sb.stopY
        sb.isMoving = false
        sb.vy = 0
        sb.layer.position = CGPoint(x: sideX, y: sb.y)
        sb.layer.transform = CATransform3DIdentity
        trimRestingSideBeads(isLeft: sb.isLeft)
      } else {
        let stretchY = min(1.30, 1.04 + sb.vy / 270.0)
        let squeezeX = 1.0 / sqrt(stretchY)
        sb.layer.position = CGPoint(x: sideX, y: sb.y)
        sb.layer.transform = CATransform3DMakeScale(squeezeX, stretchY, 1.0)
      }
    }
  }

  /// Guides a side-perimeter drop around the bottom 22pt rounded corner by surface tension
  /// so it feeds into the photorealistic hanging teardrops along the card's bottom margin.
  private func launchBottomCornerFeed(isLeft: Bool, volume: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 44 else { return }

    let r = cardCornerRadius()
    let offset: CGFloat = 1.2
    let arcRadius = r + offset
    let crawlInward = CGFloat.random(in: 6.0...min(78.0, max(10.0, w * 0.34)))

    let path = UIBezierPath()
    let endPt: CGPoint
    if isLeft {
      path.move(to: CGPoint(x: -offset, y: h - r))
      path.addArc(
        withCenter: CGPoint(x: r, y: h - r),
        radius: arcRadius,
        startAngle: .pi,
        endAngle: .pi * 0.5,
        clockwise: false
      )
      endPt = CGPoint(x: r + crawlInward, y: h + offset)
      path.addLine(to: endPt)
    } else {
      path.move(to: CGPoint(x: w + offset, y: h - r))
      path.addArc(
        withCenter: CGPoint(x: w - r, y: h - r),
        radius: arcRadius,
        startAngle: 0,
        endAngle: .pi * 0.5,
        clockwise: true
      )
      endPt = CGPoint(x: w - r - crawlInward, y: h + offset)
      path.addLine(to: endPt)
    }

    let c = CGFloat(pow(Double(max(0.5, volume)), 0.36))
    let base = min(12.0, 2.7 * c + 1.5)
    let feedLayer = CALayer()
    feedLayer.contents = Self.glassDropSprite
    feedLayer.bounds = CGRect(x: 0, y: 0, width: base, height: base * 1.12)
    feedLayer.position = endPt
    feedLayer.opacity = 0.94
    cardFXLayer.addSublayer(feedLayer)

    let dur = max(0.34, min(0.88, Double(r * 1.5 + crawlInward) / 92.0))
    activeRollovers += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak feedLayer] in
      feedLayer?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeRollovers > 0 { self.activeRollovers -= 1 }
      self.addBottomMarginWater(at: endPt.x, volume: volume)
    }

    let pos = CAKeyframeAnimation(keyPath: "position")
    pos.path = path.cgPath
    pos.duration = dur
    pos.calculationMode = .paced
    pos.timingFunction = CAMediaTimingFunction(name: .easeOut)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false
    feedLayer.add(pos, forKey: "botCornerFeed")
    CATransaction.commit()
  }

  // MARK: - Bottom Margin Surface-Tension Hanging Teardrops & Critical Mass Cascade

  private func addBottomMarginWater(at rawX: CGFloat, volume addVol: CGFloat) {
    guard isCardEdge, bounds.width > 48, bounds.height > 36 else { return }
    let range = cardTopRange()
    let x = max(range.leftX, min(range.rightX, rawX))

    var best: BottomPendantDrop?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    for bd in bottomDrops {
      let dist = abs(bd.x - x)
      if dist <= bd.visualHalfWidth + 12.0 && dist < bestDist {
        bestDist = dist
        best = bd
      }
    }

    if best == nil && bottomDrops.count >= Self.maxBottomDrops {
      for bd in bottomDrops {
        let dist = abs(bd.x - x)
        if dist < 48.0 && dist < bestDist {
          bestDist = dist
          best = bd
        }
      }
    }

    if let target = best {
      let total = min(16.0, target.volume + addVol)
      let weightedX = (target.x * target.volume + x * addVol) / max(0.01, target.volume + addVol)
      target.x = max(range.leftX, min(range.rightX, weightedX))
      target.volume = total

      if abs(target.x - x) > 1.8 {
        animateQuickMergeBead(
          from: CGPoint(x: x, y: bounds.height + 2.0),
          to: CGPoint(x: target.x, y: bounds.height + 2.4),
          size: 5.5
        )
      }
      target.applyLayout(cardHeight: bounds.height, animated: true)
      target.playSwellWobble()
      coalesceBottomDrops(around: target)
    } else if bottomDrops.count < Self.maxBottomDrops {
      let bd = BottomPendantDrop(
        x: x,
        volume: addVol,
        criticalMass: CGFloat.random(in: 4.8...8.0),
        sprite: Self.glassDropSprite
      )
      cardFXLayer.addSublayer(bd.container)
      bd.applyLayout(cardHeight: bounds.height, animated: false)
      bd.playSwellWobble()
      bottomDrops.append(bd)
      coalesceBottomDrops(around: bd)
    }
  }

  private func coalesceBottomDrops(around seed: BottomPendantDrop) {
    let range = cardTopRange()
    var current = seed

    while true {
      var matchIdx: Int?
      for (idx, other) in bottomDrops.enumerated() {
        if other === current { continue }
        let touch = (current.visualHalfWidth + other.visualHalfWidth) * 0.90 + 3.0
        if abs(other.x - current.x) < touch {
          matchIdx = idx
          break
        }
      }
      guard let idx = matchIdx else { break }

      let other = bottomDrops[idx]
      let survivor = other.volume > current.volume ? other : current
      let absorbed = survivor === other ? current : other
      if let rIdx = bottomDrops.firstIndex(where: { $0 === absorbed }) {
        bottomDrops.remove(at: rIdx)
      }

      let total = min(16.0, survivor.volume + absorbed.volume)
      let weightedX = (survivor.x * survivor.volume + absorbed.x * absorbed.volume) / max(0.01, survivor.volume + absorbed.volume)
      survivor.x = max(range.leftX, min(range.rightX, weightedX))
      survivor.volume = total

      let absContainer = absorbed.container
      let startPt = absContainer.position
      let endPt = CGPoint(x: survivor.x, y: bounds.height - 0.5)
      absContainer.opacity = 0.0
      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak absContainer] in
        absContainer?.removeFromSuperlayer()
      }
      let slide = CABasicAnimation(keyPath: "position")
      slide.fromValue = NSValue(cgPoint: startPt)
      slide.toValue = NSValue(cgPoint: endPt)
      slide.duration = 0.20
      slide.timingFunction = CAMediaTimingFunction(name: .easeIn)
      slide.fillMode = .both
      slide.isRemovedOnCompletion = false
      let fade = CABasicAnimation(keyPath: "opacity")
      fade.fromValue = 0.92
      fade.toValue = 0.0
      fade.duration = 0.20
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false
      absContainer.add(slide, forKey: "botMergePos")
      absContainer.add(fade, forKey: "botMergeFade")
      CATransaction.commit()

      survivor.applyLayout(cardHeight: bounds.height, animated: true)
      survivor.playSwellWobble()
      current = survivor
    }
  }

  private func stepBottomMarginEquilibrium(dt: CGFloat, eff: CGFloat, windLat: CGFloat) {
    if bottomDetachCooldown > 0 {
      bottomDetachCooldown = max(0, bottomDetachCooldown - CFTimeInterval(dt))
    }
    guard bottomDetachCooldown <= 0, !bottomDrops.isEmpty else { return }

    guard let heavy = bottomDrops
      .filter({ $0.volume >= $0.criticalMass })
      .max(by: { $0.volume < $1.volume })
    else { return }

    let detachX = heavy.x
    let detachY = bounds.height + heavy.pendantBottomOffset
    let dropVol = heavy.volume * 0.78
    let remnant = heavy.volume - dropVol

    if remnant < 0.75 {
      if let idx = bottomDrops.firstIndex(where: { $0 === heavy }) {
        bottomDrops.remove(at: idx)
      }
      heavy.container.removeAllAnimations()
      heavy.container.removeFromSuperlayer()
    } else {
      heavy.volume = remnant
      heavy.applyLayout(cardHeight: bounds.height, animated: true)
      heavy.playSwellWobble()
    }
    bottomDetachCooldown = max(0.35, 1.05 - Double(eff) * 0.55)

    detachAndFall(
      from: CGPoint(x: detachX, y: detachY),
      volume: dropVol,
      windLat: windLat,
      isSnow: false
    )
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

  private func spawnIncomingSnowflake(eff: CGFloat, windLat: CGFloat) {
    let landX = sampleNonUniformTopX()
    let pileH = snowHeightAt(x: landX)
    let landY = -pileH + 0.3
    let startH = CGFloat.random(in: 54...108)
    let startDrift = -windLat * startH * 0.45 + CGFloat.random(in: -16...16)
    let swayAmp = CGFloat.random(in: 8...16) * (Bool.random() ? 1.0 : -1.0)
    let flakeSize = CGFloat.random(in: 4.0...7.0) * (0.86 + eff * 0.26)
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

  private func stepSnowSettleAndClumps(eff: CGFloat, windLat: CGFloat) {
    guard isCardEdge, bounds.width > 48, bounds.height > 36 else { return }
    let maxVal = snowBins.max() ?? 0
    guard maxVal > 0.1 else { return }

    let maxH: CGFloat = 5.2 + eff * 6.2
    var next = snowBins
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

    let leftLoad = (snowBins[1] + snowBins[2] + snowBins[3] + snowBins[4]) * 0.25
    let rightLoad = (
      snowBins[Self.snowBinCount - 2] +
      snowBins[Self.snowBinCount - 3] +
      snowBins[Self.snowBinCount - 4] +
      snowBins[Self.snowBinCount - 5]
    ) * 0.25
    let clumpThreshold = CGFloat.random(in: 3.3...5.8)

    if activeRollovers < Self.maxActiveRollovers && leftLoad > clumpThreshold && CGFloat.random(in: 0..<1) < 0.38 {
      let taken = leftLoad * 0.55
      for i in 1...4 { snowBins[i] *= 0.45 }
      spawnSnowCornerClump(isLeft: true, volume: max(1.4, taken), windLat: windLat)
    }

    if activeRollovers < Self.maxActiveRollovers && rightLoad > clumpThreshold && CGFloat.random(in: 0..<1) < 0.38 {
      let taken = rightLoad * 0.55
      for i in (Self.snowBinCount - 5)...(Self.snowBinCount - 2) { snowBins[i] *= 0.45 }
      spawnSnowCornerClump(isLeft: false, volume: max(1.4, taken), windLat: windLat)
    }

    rebuildSnowPath(animated: true)
  }

  private func spawnSnowCornerClump(isLeft: Bool, volume: CGFloat, windLat: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 40 else { return }

    let r = cardCornerRadius()
    let clumpSize = max(6.5, min(11.0, 5.5 + volume * 1.1))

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

    activeRollovers += 1
    let gen = simGeneration

    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak self, weak clump] in
      clump?.removeFromSuperlayer()
      guard let self = self, self.simGeneration == gen else { return }
      if self.activeRollovers > 0 { self.activeRollovers -= 1 }
      self.detachAndFall(from: detachPt, volume: volume, windLat: windLat, isSnow: true)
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

  // MARK: - Wind-Tilted Cascade Fall & Card-to-Card Handoff

  private func findCardBelow(
    dropLocalPoint: CGPoint,
    windDriftPerPt: CGFloat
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
      guard dist > 4.0 && dist <= 280.0 else { continue }

      let projectedWinX = winPt.x + windDriftPerPt * dist
      guard projectedWinX >= otherRect.minX - 6.0 && projectedWinX <= otherRect.maxX + 6.0 else {
        continue
      }

      if dist < bestDist {
        bestDist = dist
        bestTarget = other
        let otherRange = other.cardTopRange()
        let rawLocalX = projectedWinX - otherRect.minX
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
    volume: CGFloat,
    windLat: CGFloat,
    isSnow: Bool
  ) {
    guard window != nil else { return }

    let windDriftPerPt: CGFloat = isSnow ? (windLat * 0.42) : (windLat * 0.24)
    let below = findCardBelow(dropLocalPoint: detachPt, windDriftPerPt: windDriftPerPt)

    let fallLayer = CALayer()
    if isSnow {
      let sz = max(6.0, min(10.5, 5.2 + volume))
      fallLayer.contents = Self.snowSprite
      fallLayer.bounds = CGRect(x: 0, y: 0, width: sz, height: sz)
    } else {
      let c = CGFloat(pow(Double(max(0.8, volume)), 0.36))
      let base = min(13.0, 2.75 * c + 1.55)
      fallLayer.contents = Self.glassDropSprite
      fallLayer.bounds = CGRect(x: 0, y: 0, width: base * 0.90, height: base * 1.42)
    }
    cardFXLayer.addSublayer(fallLayer)

    if let hit = below {
      let endPt = hit.endPointInSelf
      fallLayer.position = endPt
      fallLayer.opacity = 0.94

      let gravity: Double = isSnow ? 520.0 : 1220.0
      let dur = max(0.15, min(0.62, sqrt(2.0 * Double(hit.distance) / gravity)))
      let targetView = hit.target
      let targetX = hit.localX
      let handoffVol = isSnow ? max(0.8, volume * 0.72) : max(1.0, volume * 0.78)
      let gen = simGeneration

      let path = UIBezierPath()
      path.move(to: detachPt)
      let midX = detachPt.x + (endPt.x - detachPt.x) * 0.35
      let midY = detachPt.y + hit.distance * 0.42
      path.addQuadCurve(to: endPt, controlPoint: CGPoint(x: midX, y: midY))

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak self, weak fallLayer, weak targetView] in
        fallLayer?.removeFromSuperlayer()
        guard let self = self, self.simGeneration == gen else { return }
        targetView?.receiveDrop(localX: targetX, volume: handoffVol, isSnow: isSnow)
      }

      let anim = CAKeyframeAnimation(keyPath: "position")
      anim.path = path.cgPath
      anim.duration = dur
      anim.timingFunction = CAMediaTimingFunction(name: .easeIn)
      anim.fillMode = .forwards
      anim.isRemovedOnCompletion = false
      fallLayer.add(anim, forKey: "cascadeFall")
      CATransaction.commit()
    } else {
      let freeDist = CGFloat.random(in: 165...235)
      let driftX = windDriftPerPt * freeDist + (isSnow ? CGFloat.random(in: -10...10) : 0)
      let endPt = CGPoint(x: detachPt.x + driftX, y: detachPt.y + freeDist)
      fallLayer.position = endPt
      fallLayer.opacity = 0.0

      let dur: CFTimeInterval = isSnow ? Double.random(in: 0.85...1.15) : Double.random(in: 0.58...0.84)

      let path = UIBezierPath()
      path.move(to: detachPt)
      path.addQuadCurve(
        to: endPt,
        controlPoint: CGPoint(x: detachPt.x + driftX * 0.35, y: detachPt.y + freeDist * 0.45)
      )

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak fallLayer] in
        fallLayer?.removeFromSuperlayer()
      }

      let pos = CAKeyframeAnimation(keyPath: "position")
      pos.path = path.cgPath
      pos.duration = dur
      pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
      pos.fillMode = .both
      pos.isRemovedOnCompletion = false

      let fade = CAKeyframeAnimation(keyPath: "opacity")
      fade.values = [0.92, 0.76, 0.34, 0.0]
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

  /// Receives a cascading water drop or snow clump from an upper card onto this card's top border.
  func receiveDrop(localX: CGFloat, volume: CGFloat, isSnow: Bool) {
    guard isCardEdge, bounds.width > 48, window != nil, !isExternallyPaused else { return }
    if isSnow {
      guard targetKind == "snow" else { return }
      spawnMicroSplash(at: CGPoint(x: localX, y: 0.2), intensity: 1.05, isSnow: true)
      depositSnow(at: localX, amount: volume, animate: true)
    } else {
      guard targetKind == "rain" || targetKind == "storm" else { return }
      landSmallTopDrop(at: localX, volume: volume, fromCascade: true)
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

    // 7. Storm lightning overlay
    lightningLayer.backgroundColor = UIColor(red: 0.82, green: 0.90, blue: 1.0, alpha: 1.0).cgColor
    lightningLayer.opacity = 0
    layer.addSublayer(lightningLayer)

    // 8. 3-plane active rain emitter (tilted by real UI windX, zero static background drops!)
    rainEmitter.emitterShape = .line
    rainEmitter.emitterMode = .outline
    rainEmitter.renderMode = .unordered
    rainEmitter.birthRate = 0
    rainEmitter.emitterCells = [
      makeRainCell(name: "r0", birthRate: 36, velocity: 540, scale: 0.45, alpha: 0.24),
      makeRainCell(name: "r1", birthRate: 28, velocity: 760, scale: 0.72, alpha: 0.42),
      makeRainCell(name: "r2", birthRate: 18, velocity: 980, scale: 0.95, alpha: 0.60),
    ]
    layer.addSublayer(rainEmitter)

    // 9. 3-plane active snow emitter (drifted by real UI windX)
    snowEmitter.emitterShape = .line
    snowEmitter.emitterMode = .outline
    snowEmitter.renderMode = .unordered
    snowEmitter.birthRate = 0
    snowEmitter.emitterCells = [
      makeSnowCell(name: "s0", birthRate: 16, velocity: 46, scale: 0.15, alpha: 0.42),
      makeSnowCell(name: "s1", birthRate: 12, velocity: 68, scale: 0.24, alpha: 0.70),
      makeSnowCell(name: "s2", birthRate: 8,  velocity: 92, scale: 0.34, alpha: 0.88),
    ]
    layer.addSublayer(snowEmitter)

    // 10. Subtle bottom vignette
    vignetteLayer.colors = [
      UIColor.clear.cgColor,
      UIColor(red: 0.01, green: 0.02, blue: 0.05, alpha: 0.22).cgColor,
    ]
    vignetteLayer.locations = [0.74, 1.0]
    vignetteLayer.startPoint = CGPoint(x: 0.5, y: 0.0)
    vignetteLayer.endPoint = CGPoint(x: 0.5, y: 1.0)
    layer.addSublayer(vignetteLayer)

    // 11. Card-border layers (active ONLY when isCardEdge == true)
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

    cardFXLayer.masksToBounds = false
    cardFXLayer.isHidden = true
    layer.addSublayer(cardFXLayer)

    applyWindToSkyEmitters()
  }

  private func makeRainCell(
    name: String,
    birthRate: Float,
    velocity: CGFloat,
    scale: CGFloat,
    alpha: CGFloat
  ) -> CAEmitterCell {
    let cell = CAEmitterCell()
    cell.name = name
    cell.contents = Self.rainSprite
    cell.birthRate = birthRate
    cell.lifetime = 2.6
    cell.velocity = velocity
    cell.velocityRange = velocity * 0.15
    cell.xAcceleration = 0
    cell.yAcceleration = 260
    cell.emissionLongitude = .pi
    cell.scale = scale
    cell.scaleRange = scale * 0.15
    cell.color = UIColor(red: 0.84, green: 0.92, blue: 1.0, alpha: alpha).cgColor
    return cell
  }

  private func makeSnowCell(
    name: String,
    birthRate: Float,
    velocity: CGFloat,
    scale: CGFloat,
    alpha: CGFloat
  ) -> CAEmitterCell {
    let cell = CAEmitterCell()
    cell.name = name
    cell.contents = Self.snowSprite
    cell.birthRate = birthRate
    cell.lifetime = 24.0
    cell.lifetimeRange = 4.0
    cell.velocity = velocity
    cell.velocityRange = velocity * 0.22
    cell.xAcceleration = 0
    cell.yAcceleration = 3.0
    cell.emissionLongitude = .pi
    cell.emissionRange = 0.24
    cell.scale = scale
    cell.scaleRange = scale * 0.25
    cell.alphaRange = 0.18
    cell.color = UIColor(red: 0.95, green: 0.98, blue: 1.0, alpha: alpha).cgColor
    return cell
  }

  private func applyWindToSkyEmitters() {
    let rainSlant = Double(targetWindX * 0.36)
    let rainLon = Double.pi - rainSlant
    let rainXAcc = Double(targetWindX * 165.0)
    for key in ["r0", "r1", "r2"] {
      rainEmitter.setValue(NSNumber(value: rainLon), forKeyPath: "emitterCells.\(key).emissionLongitude")
      rainEmitter.setValue(NSNumber(value: rainXAcc), forKeyPath: "emitterCells.\(key).xAcceleration")
    }

    let snowSlant = Double(targetWindX * 0.30)
    let snowLon = Double.pi - snowSlant
    let snowXAcc = Double(targetWindX * 26.0)
    for key in ["s0", "s1", "s2"] {
      snowEmitter.setValue(NSNumber(value: snowLon), forKeyPath: "emitterCells.\(key).emissionLongitude")
      snowEmitter.setValue(NSNumber(value: snowXAcc), forKeyPath: "emitterCells.\(key).xAcceleration")
    }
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

    let hideCard = !isCardEdge
    cardSnowCapLayer.isHidden = hideCard
    cardFXLayer.isHidden = hideCard

    let t = max(0.0, min(1.0, targetIntensity))

    if isCardEdge {
      starsEmitter.birthRate = 0
      cloudsEmitter.birthRate = 0
      fogEmitter.birthRate = 0
      rainEmitter.birthRate = 0
      snowEmitter.birthRate = 0

      let isSnow = (targetKind == "snow")
      cardSnowCapLayer.opacity = isSnow ? 1.0 : 0.0

      CATransaction.commit()
      lightningLayer.removeAnimation(forKey: "stormFlash")
      lightningLayer.opacity = 0
      updateSimulationDriver()
      return
    }

    cardSnowCapLayer.opacity = 0

    skyGradient.colors = palette(for: targetKind, day: targetDayAmount)
    twilightGradient.opacity = Float(targetTwilightAmount * 0.75)

    let isClearish = (targetKind == "clear" || targetKind == "partlyCloudy")
    let isNight = targetDayAmount < 0.55

    celestialLayer.opacity = isClearish ? (targetKind == "clear" ? 0.85 : 0.45) : 0.0
    starsEmitter.birthRate = (isClearish && isNight) ? Float(max(0.0, 1.0 - targetDayAmount * 1.6)) : 0.0

    switch targetKind {
    case "partlyCloudy": cloudsEmitter.birthRate = 0.7
    case "cloudy":       cloudsEmitter.birthRate = 1.4
    case "rain":         cloudsEmitter.birthRate = Float(1.1 + t * 0.65)
    case "snow":         cloudsEmitter.birthRate = Float(0.95 + t * 0.55)
    case "storm":        cloudsEmitter.birthRate = 1.85
    default:             cloudsEmitter.birthRate = 0.0
    }

    fogEmitter.birthRate = targetKind == "fog" ? 1.4 : 0.0

    if targetKind == "storm" || targetKind == "rain" {
      let effRain = min(1.0, t + (targetKind == "storm" ? 0.25 : 0.0))
      let effPow = CGFloat(pow(Double(effRain), 1.35))
      rainEmitter.birthRate = Float(0.03 + effPow * 1.95)
      rainEmitter.velocity = Float(0.62 + effRain * 0.65)
      rainEmitter.scale = Float(0.68 + effRain * 0.44)
    } else {
      rainEmitter.birthRate = 0.0
    }

    if targetKind == "snow" {
      let snowPow = CGFloat(pow(Double(t), 1.30))
      snowEmitter.birthRate = Float(0.04 + snowPow * 1.90)
      snowEmitter.velocity = Float(0.66 + t * 0.54)
      snowEmitter.scale = Float(0.72 + t * 0.42)
    } else {
      snowEmitter.birthRate = 0.0
    }

    applyWindToSkyEmitters()
    CATransaction.commit()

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

    updateSimulationDriver()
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

  /// Photorealistic translucent glass water droplet (used un-stretched on borders & clusters).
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

    let dropRect = CGRect(x: s * 0.17, y: s * 0.11, width: s * 0.66, height: s * 0.78)

    if let shadowGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 0.0, green: 0.03, blue: 0.08, alpha: 0.34).cgColor,
        UIColor(red: 0.0, green: 0.03, blue: 0.08, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.55, 1.0]
    ) {
      let c = CGPoint(x: s * 0.50, y: s * 0.45)
      ctx.drawRadialGradient(shadowGrad, startCenter: c, startRadius: s * 0.10, endCenter: c, endRadius: s * 0.43, options: [])
    }

    ctx.saveGState()
    let dropPath = CGPath(ellipseIn: dropRect, transform: nil)
    ctx.addPath(dropPath)
    ctx.clip()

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

    if let causticGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 0.92, green: 0.97, blue: 1.0, alpha: 0.50).cgColor,
        UIColor(red: 0.92, green: 0.97, blue: 1.0, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.0, 1.0]
    ) {
      let cc = CGPoint(x: s * 0.50, y: s * 0.24)
      ctx.drawRadialGradient(causticGrad, startCenter: cc, startRadius: 0, endCenter: cc, endRadius: s * 0.26, options: [])
    }

    if let specGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(white: 1.0, alpha: 0.96).cgColor,
        UIColor(white: 1.0, alpha: 0.32).cgColor,
        UIColor(white: 1.0, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.0, 0.45, 1.0]
    ) {
      let sc = CGPoint(x: s * 0.38, y: s * 0.69)
      ctx.drawRadialGradient(specGrad, startCenter: sc, startRadius: 0, endCenter: sc, endRadius: s * 0.11, options: [])
    }

    if let microGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(white: 1.0, alpha: 0.55).cgColor,
        UIColor(white: 1.0, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.0, 1.0]
    ) {
      let mc = CGPoint(x: s * 0.60, y: s * 0.29)
      ctx.drawRadialGradient(microGrad, startCenter: mc, startRadius: 0, endCenter: mc, endRadius: s * 0.055, options: [])
    }

    ctx.restoreGState()

    ctx.addPath(dropPath)
    ctx.setStrokeColor(UIColor(red: 0.88, green: 0.96, blue: 1.0, alpha: 0.34).cgColor)
    ctx.setLineWidth(max(1.0, s * 0.02))
    ctx.strokePath()

    return ctx.makeImage()
  }
}
