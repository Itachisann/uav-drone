import ExpoModulesCore
import QuartzCore
import UIKit

/// Single shared VSync CADisplayLink coordinator (60fps, `.common` RunLoop mode) that steps
/// all visible active card-edge weather views in one synchronized batch per frame so vertical
/// scrolling stays buttery smooth without timer contention.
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

/// 4-layer optical Bezier/metaball liquid meniscus for dark frosted glass card borders.
/// Renders organic, variable-thickness curved water pools (top edge) and surface-tension
/// hanging pendant drops (bottom margin) with contact shadow, translucent refractive body
/// gradient, 3D Fresnel rim catchlight, and crisp specular highlights — ZERO stretched textures.
private final class OrganicLiquidMeniscus {
  let container = CALayer()
  private let shadowLayer = CAShapeLayer()
  private let bodyGradLayer = CAGradientLayer()
  private let bodyMaskLayer = CAShapeLayer()
  private let rimLightLayer = CAShapeLayer()
  private let specularLayer = CAShapeLayer()
  private let isBottom: Bool
  private var bandY: CGFloat = -14
  private var bandH: CGFloat = 16

  init(isBottom: Bool) {
    self.isBottom = isBottom
    container.masksToBounds = false

    // 1. Soft dark contact shadow grounding the liquid on dark frosted glass
    shadowLayer.fillColor = UIColor(red: 0.01, green: 0.03, blue: 0.08, alpha: 0.36).cgColor
    shadowLayer.shadowColor = UIColor(red: 0.0, green: 0.02, blue: 0.06, alpha: 0.55).cgColor
    shadowLayer.shadowOffset = CGSize(width: 0, height: isBottom ? 2.2 : 1.3)
    shadowLayer.shadowRadius = 2.4
    shadowLayer.shadowOpacity = 1.0
    container.addSublayer(shadowLayer)

    // 2. Refractive translucent liquid volume masked to the exact organic Bezier silhouette
    if isBottom {
      // Bottom hanging pendant drop: clear contact neck -> dark refractive core -> bright bottom caustic lens
      bodyGradLayer.colors = [
        UIColor(red: 0.52, green: 0.76, blue: 0.96, alpha: 0.16).cgColor,
        UIColor(red: 0.04, green: 0.10, blue: 0.20, alpha: 0.42).cgColor,
        UIColor(red: 0.68, green: 0.88, blue: 1.00, alpha: 0.34).cgColor,
        UIColor(red: 0.90, green: 0.97, blue: 1.00, alpha: 0.62).cgColor,
      ]
      bodyGradLayer.locations = [0.0, 0.36, 0.72, 1.0]
    } else {
      // Top border liquid pool: dark inverted upper dome -> clear glass interior -> bright lower caustic rim
      bodyGradLayer.colors = [
        UIColor(red: 0.04, green: 0.11, blue: 0.22, alpha: 0.44).cgColor,
        UIColor(red: 0.62, green: 0.82, blue: 0.98, alpha: 0.15).cgColor,
        UIColor(red: 0.78, green: 0.92, blue: 1.00, alpha: 0.36).cgColor,
        UIColor(red: 0.92, green: 0.98, blue: 1.00, alpha: 0.56).cgColor,
      ]
      bodyGradLayer.locations = [0.0, 0.40, 0.76, 1.0]
    }
    bodyGradLayer.startPoint = CGPoint(x: 0.5, y: 0.0)
    bodyGradLayer.endPoint = CGPoint(x: 0.5, y: 1.0)
    bodyMaskLayer.fillColor = UIColor.white.cgColor
    bodyGradLayer.mask = bodyMaskLayer
    container.addSublayer(bodyGradLayer)

    // 3. Crisp 3D Fresnel luminous rim along the curved outer surface
    rimLightLayer.fillColor = nil
    rimLightLayer.strokeColor = UIColor(red: 0.88, green: 0.96, blue: 1.0, alpha: 0.72).cgColor
    rimLightLayer.lineWidth = 0.95
    rimLightLayer.lineCap = .round
    rimLightLayer.lineJoin = .round
    container.addSublayer(rimLightLayer)

    // 4. Glossy upper-left specular highlight arcs perched on every organic lobe crest
    specularLayer.fillColor = nil
    specularLayer.strokeColor = UIColor(white: 1.0, alpha: 0.88).cgColor
    specularLayer.lineWidth = 1.15
    specularLayer.lineCap = .round
    container.addSublayer(specularLayer)
  }

  func updateFrame(for cardBounds: CGRect) {
    container.frame = cardBounds
    shadowLayer.frame = cardBounds
    rimLightLayer.frame = cardBounds
    specularLayer.frame = cardBounds

    if isBottom {
      bandY = cardBounds.height - 2.0
      bandH = 20.0
    } else {
      bandY = -14.0
      bandH = 16.0
    }
    bodyGradLayer.frame = CGRect(x: 0, y: bandY, width: cardBounds.width, height: bandH)
    bodyMaskLayer.frame = bodyGradLayer.bounds
  }

  func clear() {
    shadowLayer.path = nil
    bodyMaskLayer.path = nil
    rimLightLayer.path = nil
    specularLayer.path = nil
  }

  struct Lobe {
    let x: CGFloat
    let halfWidth: CGFloat
    let height: CGFloat
    let bulgeRatio: CGFloat // 0..1; near 1.0 adds downward gravity necking for bottom pendant drops
  }

  /// Renders isolated organic metaball Bezier islands for every coalesced cluster along the border.
  func rebuild(lobes: [Lobe], rangeLeft: CGFloat, rangeRight: CGFloat, cardHeight: CGFloat) {
    guard !lobes.isEmpty, rangeRight > rangeLeft + 6 else {
      clear()
      return
    }

    let sorted = lobes.sorted { $0.x < $1.x }

    // Partition into completely separate contiguous islands (dry glass between distant puddles!)
    var islands: [[Lobe]] = []
    var current: [Lobe] = [sorted[0]]
    var currentMaxX = sorted[0].x + sorted[0].halfWidth

    for i in 1..<sorted.count {
      let lobe = sorted[i]
      let lobeMinX = lobe.x - lobe.halfWidth
      if lobeMinX <= currentMaxX + 5.0 {
        current.append(lobe)
        currentMaxX = max(currentMaxX, lobe.x + lobe.halfWidth)
      } else {
        islands.append(current)
        current = [lobe]
        currentMaxX = lobe.x + lobe.halfWidth
      }
    }
    islands.append(current)

    let fillPath = UIBezierPath()
    let rimPath = UIBezierPath()
    let specPath = UIBezierPath()

    let baseY: CGFloat = isBottom ? (cardHeight - 0.6) : 0.8
    let dirY: CGFloat = isBottom ? 1.0 : -1.0

    for island in islands {
      let minX = max(rangeLeft, island.map { $0.x - $0.halfWidth }.min() ?? rangeLeft)
      let maxX = min(rangeRight, island.map { $0.x + $0.halfWidth }.max() ?? rangeRight)
      let span = maxX - minX
      guard span > 3.0 else { continue }

      let steps = max(10, min(32, Int(ceil(span / 2.2))))
      var pts: [CGPoint] = []
      pts.reserveCapacity(steps + 1)

      for s in 0...steps {
        let u = CGFloat(s) / CGFloat(steps)
        let x = minX + u * span

        // Metaball smooth power-sum: merges touching lobes with concave organic bridges
        var sumPow: CGFloat = 0
        for lobe in island {
          let sigma = max(2.2, lobe.halfWidth * 0.48)
          let dx = x - lobe.x
          let g = exp(-(dx * dx) / (2.0 * sigma * sigma))
          // Subtle gravity pendant profile sharpening as bottom drops approach critical mass
          let shaped = (isBottom && lobe.bulgeRatio > 0.45)
            ? CGFloat(pow(Double(g), Double(1.0 + (lobe.bulgeRatio - 0.45) * 0.65)))
            : g
          let contrib = lobe.height * shaped
          if contrib > 0.01 {
            sumPow += CGFloat(pow(Double(contrib), 1.65))
          }
        }
        var h = sumPow > 0 ? CGFloat(pow(Double(sumPow), 1.0 / 1.65)) : 0
        // Smooth surface-tension contact-angle taper at island endpoints
        let endTaper = min(1.0, sin(u * .pi) * 2.4)
        h = min(isBottom ? 13.5 : 8.5, h * endTaper)
        pts.append(CGPoint(x: x, y: baseY + dirY * h))
      }

      // Closed smooth quadratic Bezier body
      fillPath.move(to: CGPoint(x: minX, y: baseY))
      fillPath.addLine(to: pts[0])
      rimPath.move(to: pts[0])

      for i in 1..<(pts.count - 1) {
        let mid = CGPoint(
          x: (pts[i].x + pts[i + 1].x) * 0.5,
          y: (pts[i].y + pts[i + 1].y) * 0.5
        )
        fillPath.addQuadCurve(to: mid, controlPoint: pts[i])
        rimPath.addQuadCurve(to: mid, controlPoint: pts[i])
      }
      if let last = pts.last {
        fillPath.addLine(to: last)
        rimPath.addLine(to: last)
      }
      fillPath.addLine(to: CGPoint(x: maxX, y: baseY))
      fillPath.close()

      // Glossy specular crescent perched on the upper-left slope of every lobe crest
      for lobe in island where lobe.height >= 2.1 {
        let lx0 = max(minX + 1.5, lobe.x - lobe.halfWidth * 0.52)
        let lx1 = min(maxX - 1.5, lobe.x - lobe.halfWidth * 0.04)
        guard lx1 > lx0 + 1.5 else { continue }
        let ly0 = baseY + dirY * (lobe.height * (isBottom ? 0.58 : 0.64))
        let ly1 = baseY + dirY * (lobe.height * (isBottom ? 0.78 : 0.84))
        let lMidX = (lx0 + lx1) * 0.5
        let lCtrlY = baseY + dirY * (lobe.height * (isBottom ? 0.74 : 0.82))
        specPath.move(to: CGPoint(x: lx0, y: ly0))
        specPath.addQuadCurve(to: CGPoint(x: lx1, y: ly1), controlPoint: CGPoint(x: lMidX, y: lCtrlY))
      }
    }

    shadowLayer.path = fillPath.cgPath
    rimLightLayer.path = rimPath.cgPath
    specularLayer.path = specPath.cgPath

    var tx = CGAffineTransform(translationX: 0, y: -bandY)
    bodyMaskLayer.path = fillPath.cgPath.copy(using: &tx)
  }
}

/// Apple Weather-style native CoreAnimation sky & real-time card liquid physics renderer.
/// - Background sky (`!isCardEdge`): zero static background droplets — only active wind-driven
///   rain/snow, sky palette, clouds, fog, stars, and storm lightning on the Render Server.
/// - Card overlays (`isCardEdge`): 60fps CADisplayLink-synchronized pure coalescence physics
///   with organic Bezier liquid menisci (top & bottom margins), sliding card-face drops with
///   optical lens refraction & evaporating moisture trails, perimeter latching, and wind-tilted
///   cascading drips between cards.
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

  // MARK: - Card-Edge & Surface Layers (active ONLY when isCardEdge == true)
  private let topMeniscus = OrganicLiquidMeniscus(isBottom: false)
  private let bottomMeniscus = OrganicLiquidMeniscus(isBottom: true)
  private let cardSnowCapLayer = CAShapeLayer()
  private let cardFXLayer = CALayer()

  // Weak registry of active card-edge views for card-to-card cascade physics
  private static let cardEdgeRegistry = NSHashTable<WeatherSkyMetalView>.weakObjects()

  // MARK: - Physical Droplet Models (Pure Coalescence)

  /// Discrete water node along the top card border.
  /// Small unmerged droplets (< 1.65) render with a natural circular sprite (never stretched).
  /// Once 2+ droplets coalesce (>= 1.65), the node renders seamlessly through `topMeniscus`
  /// as an organic Bezier metaball liquid pool!
  private final class TopEdgeNode {
    var x: CGFloat
    var volume: CGFloat
    let cornerPinThreshold: CGFloat
    let faceSpillThreshold: CGFloat
    var spriteLayer: CALayer? // present ONLY while small & unmerged (volume < 1.65)

    init(
      x: CGFloat,
      volume: CGFloat,
      cornerPinThreshold: CGFloat,
      faceSpillThreshold: CGFloat,
      spriteLayer: CALayer?
    ) {
      self.x = x
      self.volume = volume
      self.cornerPinThreshold = cornerPinThreshold
      self.faceSpillThreshold = faceSpillThreshold
      self.spriteLayer = spriteLayer
    }

    var isMeniscus: Bool {
      return volume >= 1.65
    }

    var halfWidth: CGFloat {
      if volume < 1.65 {
        let c = CGFloat(pow(Double(max(0.2, volume)), 0.35))
        return (2.2 * c + 1.2) * 0.72
      }
      let excess = volume - 1.65
      return min(34.0, 4.6 + 3.4 * CGFloat(pow(Double(excess), 0.62)))
    }

    var meniscusHeight: CGFloat {
      let c = CGFloat(pow(Double(max(0.4, volume)), 0.34))
      return min(6.8, 1.85 * c + 1.10)
    }

    var leftEdge: CGFloat { x - halfWidth }
    var rightEdge: CGFloat { x + halfWidth }
  }

  /// Discrete droplet on the card's front glass surface.
  /// Starts small; grows ONLY via coalescence; slides downward when mass overcomes friction,
  /// renders an optical lens caustic halo when large, leaves evaporating moisture trails,
  /// latches onto side perimeters if blown laterally, and feeds into the bottom margin!
  private final class SurfaceDrop {
    var x: CGFloat
    var y: CGFloat
    var volume: CGFloat
    let pinThreshold: CGFloat
    let layer: CALayer
    let lensHaloLayer: CALayer
    var isSliding: Bool = false
    var vy: CGFloat = 0
    var vx: CGFloat = 0
    var trailLastPt: CGPoint
    var age: CFTimeInterval = 0

    init(x: CGFloat, y: CGFloat, volume: CGFloat, pinThreshold: CGFloat, layer: CALayer, lensHaloLayer: CALayer) {
      self.x = x
      self.y = y
      self.volume = volume
      self.pinThreshold = pinThreshold
      self.layer = layer
      self.lensHaloLayer = lensHaloLayer
      self.trailLastPt = CGPoint(x: x, y: y)
    }

    var baseDiameter: CGFloat {
      let c = CGFloat(pow(Double(max(0.25, volume)), 0.36))
      return min(15.5, 3.1 * c + 1.7)
    }

    var visualRadius: CGFloat {
      return baseDiameter * 0.36
    }
  }

  /// Discrete drop clinging to or running down the left/right vertical perimeter of a card.
  /// Stops at weight-dependent heights, coalesces cumulatively, and flows into the bottom margin!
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
      return CGSize(width: b * 0.96, height: b * 1.34)
    }

    var visualHeight: CGFloat {
      return layerSize.height * 0.78
    }
  }

  /// Hanging surface-tension water drop accumulating along the bottom margin of a card.
  /// Rendered through `bottomMeniscus` as an organic Bezier pendant drop until mass exceeds
  /// `criticalMass`, at which point it detaches and cascades onto the card underneath!
  private final class BottomPendantNode {
    var x: CGFloat
    var volume: CGFloat
    let criticalMass: CGFloat
    var swayBias: CGFloat

    init(x: CGFloat, volume: CGFloat, criticalMass: CGFloat) {
      self.x = x
      self.volume = volume
      self.criticalMass = criticalMass
      self.swayBias = CGFloat.random(in: -1...1)
    }

    var halfWidth: CGFloat {
      let c = CGFloat(pow(Double(max(0.4, volume)), 0.42))
      return min(18.0, 3.0 * c + 2.2)
    }

    var pendantHeight: CGFloat {
      let ratio = min(1.15, volume / max(1.0, criticalMass))
      let base = 2.0 * CGFloat(pow(Double(max(0.4, volume)), 0.36)) + 1.2
      // Swells downward noticeably as it approaches critical detachment mass
      return min(12.5, base * (0.85 + ratio * 0.58))
    }

    var bulgeRatio: CGFloat {
      return min(1.0, volume / max(1.0, criticalMass))
    }
  }

  // MARK: - Simulation Limits & State
  private static let snowBinCount = 40
  private static let maxTopNodes = 14
  private static let maxSurfaceDrops = 6
  private static let maxSideBeadsPerSide = 5
  private static let maxBottomNodes = 8
  private static let maxActiveRollovers = 3

  private var topNodes: [TopEdgeNode] = []
  private var surfaceDrops: [SurfaceDrop] = []
  private var sideBeads: [SideBead] = []
  private var bottomNodes: [BottomPendantNode] = []

  private var topMeniscusDirty: Bool = false
  private var bottomMeniscusDirty: Bool = false
  private var cornerCooldownLeft: CFTimeInterval = 0
  private var cornerCooldownRight: CFTimeInterval = 0
  private var faceSpillCooldown: CFTimeInterval = 0
  private var bottomDetachCooldown: CFTimeInterval = 0

  private var snowBins: [CGFloat] = Array(repeating: 0, count: WeatherSkyMetalView.snowBinCount)
  private var snowBinBias: [CGFloat] = []
  private var snowSettleAccum: CFTimeInterval = 0

  private var cardSpawnRateScale: CGFloat = 1.0
  private var cardHotspots: [CGFloat] = [0.24, 0.76]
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

  // Cached procedural sprites (shared once across all instances)
  private static let snowSprite: CGImage? = makeRadialSprite(size: 16, innerAlpha: 1.0, falloffPower: 1.8)
  private static let starSprite: CGImage? = makeRadialSprite(size: 8, innerAlpha: 1.0, falloffPower: 2.2)
  private static let cloudSprite: CGImage? = makeRadialSprite(size: 128, innerAlpha: 0.34, falloffPower: 2.1)
  private static let haloSprite: CGImage? = makeRadialSprite(size: 256, innerAlpha: 0.55, falloffPower: 2.6)
  private static let rainSprite: CGImage? = makeRainStreakSprite(width: 4, height: 52)
  private static let glassDropSprite: CGImage? = makeGlassDropSprite(size: 64)
  private static let opticalLensSprite: CGImage? = makeOpticalLensSprite(size: 64)

  // MARK: - Init & Lifecycle

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)

    isOpaque = false
    clipsToBounds = true
    isUserInteractionEnabled = false
    backgroundColor = .clear

    // Unique per-card non-uniform accumulation hotspots (1, 2, or 3 zones)
    cardSpawnRateScale = CGFloat.random(in: 0.74...1.30)
    let hotspotCount = Int.random(in: 1...3)
    if hotspotCount == 1 {
      let pick = CGFloat.random(in: 0..<1)
      let pos: CGFloat = pick < 0.42
        ? CGFloat.random(in: 0.07...0.28)
        : (pick < 0.84 ? CGFloat.random(in: 0.72...0.93) : CGFloat.random(in: 0.35...0.65))
      cardHotspots = [pos]
    } else if hotspotCount == 2 {
      cardHotspots = [CGFloat.random(in: 0.08...0.42), CGFloat.random(in: 0.58...0.92)]
    } else {
      cardHotspots = [
        CGFloat.random(in: 0.07...0.25),
        CGFloat.random(in: 0.39...0.61),
        CGFloat.random(in: 0.75...0.93),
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

    // Rain & snow spawned with generous horizontal overscan so wind-slanted rain covers full width
    rainEmitter.frame = b
    rainEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: -24)
    rainEmitter.emitterSize = CGSize(width: b.width * 1.65, height: 1)

    snowEmitter.frame = b
    snowEmitter.emitterPosition = CGPoint(x: b.width * 0.5, y: -14)
    snowEmitter.emitterSize = CGSize(width: b.width * 1.50, height: 1)

    // Card-edge weather layers
    let r = cardCornerRadius()
    topMeniscus.updateFrame(for: b)
    bottomMeniscus.updateFrame(for: b)
    cardSnowCapLayer.frame = b
    cardFXLayer.frame = b

    if isCardEdge {
      let range = cardTopRange()
      for node in topNodes {
        node.x = max(range.leftX, min(range.rightX, node.x))
        if let sp = node.spriteLayer {
          sp.position = CGPoint(x: node.x, y: 0.8 - sp.bounds.height * 0.37)
        }
      }
      for sb in sideBeads {
        let sx: CGFloat = sb.isLeft ? -1.1 : (b.width + 1.1)
        sb.y = max(r, min(max(r, b.height - r), sb.y))
        sb.layer.position = CGPoint(x: sx, y: sb.y)
      }
      for bn in bottomNodes {
        bn.x = max(range.leftX, min(range.rightX, bn.x))
      }
      if targetKind == "snow" {
        rebuildSnowPath(animated: false)
      } else {
        rebuildTopMeniscus()
        rebuildBottomMeniscus()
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

    // Background sky has ZERO static/CPU droplets (pure Render Server CAEmitterLayer at 0% CPU!).
    // Only visible card-edge views with active rain/storm/snow register on the shared 60fps CADisplayLink.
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

  /// Instantaneous lateral wind with organic gust modulation ([-1.25 .. +1.25]).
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
    faceSpillCooldown = 0
    bottomDetachCooldown = 0
    topMeniscusDirty = false
    bottomMeniscusDirty = false

    for n in topNodes {
      n.spriteLayer?.removeAllAnimations()
      n.spriteLayer?.removeFromSuperlayer()
    }
    topNodes.removeAll()

    for sd in surfaceDrops {
      sd.layer.removeAllAnimations()
      sd.layer.removeFromSuperlayer()
      sd.lensHaloLayer.removeAllAnimations()
      sd.lensHaloLayer.removeFromSuperlayer()
    }
    surfaceDrops.removeAll()

    for sb in sideBeads {
      sb.layer.removeAllAnimations()
      sb.layer.removeFromSuperlayer()
    }
    sideBeads.removeAll()

    bottomNodes.removeAll()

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
    topMeniscus.clear()
    bottomMeniscus.clear()
    cardSnowCapLayer.removeAllAnimations()
    cardSnowCapLayer.path = nil
    CATransaction.commit()
  }

  // MARK: - Synchronized 60fps Frame Step (Called by WeatherDisplayLinkDriver)

  fileprivate func stepFrame(dt: CGFloat, now: CFTimeInterval) {
    guard isCardEdge, bounds.width > 48, bounds.height > 32, let win = window else { return }

    // Skip spawning new incoming particles for cards far outside the visible viewport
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

    // Rain / Storm pure coalescence & gravity physics
    if isNearViewport {
      let rate = (0.22 + effPow * 4.60) * (bounds.width / 340.0) * cardSpawnRateScale
      let prob = min(0.55, rate * dt)
      if activeIncoming < 7 && CGFloat.random(in: 0..<1) < prob {
        // Every incoming drop starts SMALL — large drops & menisci form EXCLUSIVELY via coalescence!
        if CGFloat.random(in: 0..<1) < 0.68 {
          spawnSmallIncomingTopDrop(eff: eff, windLat: windLat)
        } else if surfaceDrops.count < Self.maxSurfaceDrops {
          spawnSmallIncomingSurfaceDrop(eff: eff, windLat: windLat)
        }
      }
    }

    CATransaction.begin()
    CATransaction.setDisableActions(true)

    stepTopBorderEquilibrium(dt: dt, eff: eff)
    stepSurfaceDrops(dt: dt, eff: eff, windLat: windLat)
    stepSideBeads(dt: dt, eff: eff)
    stepBottomMarginEquilibrium(dt: dt, eff: eff, windLat: windLat)

    if topMeniscusDirty {
      topMeniscusDirty = false
      rebuildTopMeniscus()
    }
    if bottomMeniscusDirty {
      bottomMeniscusDirty = false
      rebuildBottomMeniscus()
    }

    CATransaction.commit()
  }

  // MARK: - Section 3: Small Incoming Drops (Zero Direct Big-Drop Spawning)

  private func spawnSmallIncomingTopDrop(eff: CGFloat, windLat: CGFloat) {
    let landX = sampleNonUniformTopX()
    let startH = CGFloat.random(in: 36...76)
    let slantPerPt = windLat * 0.34
    let startPt = CGPoint(x: landX - slantPerPt * startH, y: -startH)

    // Strictly small incoming droplets only! Big drops & puddles form exclusively by coalescing.
    let dropVol = CGFloat.random(in: 0.32...1.05) * (0.82 + eff * 0.28)
    let sz = 2.6 * CGFloat(pow(Double(dropVol), 0.36)) + 2.2
    let endPt = CGPoint(x: landX, y: 0.8 - sz * 0.38)
    let fallDur = max(0.24, Double.random(in: 0.34...0.50) - Double(eff) * 0.07)

    let drop = CALayer()
    drop.contents = Self.glassDropSprite
    drop.bounds = CGRect(x: 0, y: 0, width: sz * 0.92, height: sz * 1.18)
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

  private func spawnSmallIncomingSurfaceDrop(eff: CGFloat, windLat: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 64, h > 56 else { return }

    let r = cardCornerRadius()
    let landX = CGFloat.random(in: max(14, r * 0.7)...max(16, w - r * 0.7))
    let landY = CGFloat.random(in: max(14, h * 0.10)...max(18, h * 0.72))
    let dropVol = CGFloat.random(in: 0.35...1.05) * (0.82 + eff * 0.25)

    // Brief falling approach onto the glass surface
    let startH: CGFloat = 24.0
    let startPt = CGPoint(x: landX - windLat * 0.32 * startH, y: landY - startH)
    let endPt = CGPoint(x: landX, y: landY)
    let sz = 2.5 * CGFloat(pow(Double(dropVol), 0.36)) + 2.0

    let drop = CALayer()
    drop.contents = Self.glassDropSprite
    drop.bounds = CGRect(x: 0, y: 0, width: sz, height: sz * 1.12)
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
      self.landSurfaceDrop(at: endPt, volume: dropVol)
    }

    let pos = CABasicAnimation(keyPath: "position")
    pos.fromValue = NSValue(cgPoint: startPt)
    pos.toValue = NSValue(cgPoint: endPt)
    pos.duration = 0.16
    pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false

    let alpha = CAKeyframeAnimation(keyPath: "opacity")
    alpha.values = [0.0, 0.72, 0.85]
    alpha.keyTimes = [0.0, 0.45, 1.0]
    alpha.duration = 0.16
    alpha.fillMode = .forwards
    alpha.isRemovedOnCompletion = false

    drop.add(pos, forKey: "surfIn")
    drop.add(alpha, forKey: "surfFade")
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

  // MARK: - Top Border Pure Coalescence & Organic Bezier Meniscus

  private func landSmallTopDrop(at rawX: CGFloat, volume addVol: CGFloat, fromCascade: Bool) {
    guard isCardEdge, bounds.width > 48 else { return }
    let range = cardTopRange()
    let x = max(range.leftX, min(range.rightX, rawX))

    if fromCascade || addVol >= 1.2 {
      spawnMicroSplash(at: CGPoint(x: x, y: 0.2), intensity: fromCascade ? 1.25 : 0.80, isSnow: false)
    }

    // Look for an existing top node in contact/capture range -> physical coalescence!
    var bestNode: TopEdgeNode?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    let extraReach: CGFloat = fromCascade ? 9.0 : 5.5
    for node in topNodes {
      let dist = abs(node.x - x)
      let capture = node.halfWidth + extraReach
      if dist <= capture && dist < bestDist {
        bestDist = dist
        bestNode = node
      }
    }

    if bestNode == nil && topNodes.count >= Self.maxTopNodes {
      for node in topNodes {
        let dist = abs(node.x - x)
        if dist < 34.0 && dist < bestDist {
          bestDist = dist
          bestNode = node
        }
      }
    }

    if let target = bestNode {
      let oldWasSmall = !target.isMeniscus
      let totalVol = min(48.0, target.volume + addVol)
      let newX = (target.x * target.volume + x * addVol) / max(0.01, target.volume + addVol)
      target.x = max(range.leftX, min(range.rightX, newX))
      target.volume = totalVol

      // Animate small incoming droplet smoothly gliding into the target node
      let startPt = CGPoint(x: x, y: -1.4)
      let endPt = CGPoint(x: target.x, y: -1.4)
      if abs(startPt.x - endPt.x) > 1.5 {
        animateQuickMergeBead(from: startPt, to: endPt, size: 5.0)
      }

      if target.isMeniscus {
        // Transition seamlessly from circular droplet sprite into organic Bezier meniscus!
        if oldWasSmall, let sp = target.spriteLayer {
          sp.removeAllAnimations()
          sp.removeFromSuperlayer()
          target.spriteLayer = nil
        }
        topMeniscusDirty = true
      } else if let sp = target.spriteLayer {
        updateSmallTopSprite(sp, node: target)
      }

      coalesceTouchingTopNodes(around: target)
      // Instant equilibrium check right after coalescence!
      evaluateTopNodeEquilibrium(target)
    } else if topNodes.count < Self.maxTopNodes {
      let spriteLayer: CALayer?
      if addVol < 1.65 {
        let sp = CALayer()
        sp.contents = Self.glassDropSprite
        sp.opacity = 0.94
        cardFXLayer.addSublayer(sp)
        spriteLayer = sp
      } else {
        spriteLayer = nil
      }

      let node = TopEdgeNode(
        x: x,
        volume: addVol,
        cornerPinThreshold: CGFloat.random(in: 4.5...8.5),
        faceSpillThreshold: CGFloat.random(in: 7.5...12.5),
        spriteLayer: spriteLayer
      )
      if let sp = spriteLayer {
        updateSmallTopSprite(sp, node: node)
        let pop = CAKeyframeAnimation(keyPath: "transform.scale")
        pop.values = [0.45, 1.18, 0.94, 1.0]
        pop.keyTimes = [0.0, 0.40, 0.74, 1.0]
        pop.duration = 0.24
        sp.add(pop, forKey: "topPop")
      } else {
        topMeniscusDirty = true
      }
      topNodes.append(node)
      coalesceTouchingTopNodes(around: node)
      evaluateTopNodeEquilibrium(node)
    }
  }

  private func updateSmallTopSprite(_ sp: CALayer, node: TopEdgeNode) {
    // Strictly natural circular/oblate drop proportions (NEVER artificially stretched!)
    let c = CGFloat(pow(Double(max(0.20, node.volume)), 0.36))
    let d = 2.75 * c + 2.0
    let w = d * 1.16
    let h = d * 0.98
    CATransaction.begin()
    CATransaction.setDisableActions(false)
    CATransaction.setAnimationDuration(0.16)
    sp.bounds = CGRect(x: 0, y: 0, width: w, height: h)
    sp.position = CGPoint(x: node.x, y: 0.8 - h * 0.37)
    CATransaction.commit()
  }

  private func animateQuickMergeBead(from startPt: CGPoint, to endPt: CGPoint, size: CGFloat) {
    let join = CALayer()
    join.contents = Self.glassDropSprite
    join.bounds = CGRect(x: 0, y: 0, width: size, height: size * 0.96)
    join.position = endPt
    join.opacity = 0.0
    cardFXLayer.addSublayer(join)

    let dur: CFTimeInterval = 0.16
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

    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = [0.88, 0.78, 0.0]
    fade.keyTimes = [0.0, 0.62, 1.0]
    fade.duration = dur
    fade.fillMode = .both
    fade.isRemovedOnCompletion = false

    join.add(slide, forKey: "mSlide")
    join.add(fade, forKey: "mFade")
    CATransaction.commit()
  }

  private func coalesceTouchingTopNodes(around seed: TopEdgeNode) {
    let range = cardTopRange()
    var current = seed

    while true {
      var matchIdx: Int?
      for (idx, other) in topNodes.enumerated() {
        if other === current { continue }
        let touch = (current.halfWidth + other.halfWidth) * 0.92 + 2.5
        if abs(other.x - current.x) < touch {
          matchIdx = idx
          break
        }
      }
      guard let idx = matchIdx else { break }

      let other = topNodes[idx]
      let survivor = other.volume > current.volume ? other : current
      let absorbed = survivor === other ? current : other

      if let rIdx = topNodes.firstIndex(where: { $0 === absorbed }) {
        topNodes.remove(at: rIdx)
      }

      let combined = min(48.0, survivor.volume + absorbed.volume)
      let weightedX = (survivor.x * survivor.volume + absorbed.x * absorbed.volume) / max(0.01, survivor.volume + absorbed.volume)
      let oldAbsX = absorbed.x
      survivor.x = max(range.leftX, min(range.rightX, weightedX))
      survivor.volume = combined

      if let sp = absorbed.spriteLayer {
        sp.removeAllAnimations()
        sp.removeFromSuperlayer()
        absorbed.spriteLayer = nil
      }
      animateQuickMergeBead(
        from: CGPoint(x: oldAbsX, y: -1.6),
        to: CGPoint(x: survivor.x, y: -1.6),
        size: min(8.0, 4.5 + absorbed.volume * 0.8)
      )

      if survivor.isMeniscus {
        if let sp = survivor.spriteLayer {
          sp.removeAllAnimations()
          sp.removeFromSuperlayer()
          survivor.spriteLayer = nil
        }
        topMeniscusDirty = true
      } else if let sp = survivor.spriteLayer {
        updateSmallTopSprite(sp, node: survivor)
      }
      current = survivor
    }
  }

  /// Instant weight vs surface-tension equilibrium check right after a fusion on the top edge.
  private func evaluateTopNodeEquilibrium(_ node: TopEdgeNode) {
    guard bounds.width > 48, bounds.height > 44 else { return }
    let range = cardTopRange()

    // 1. Edge pool reaching left or right rounded corner -> break off onto side perimeter!
    if activeRollovers < Self.maxActiveRollovers {
      if cornerCooldownLeft <= 0 && node.leftEdge <= range.leftX + 10.0 && node.volume >= node.cornerPinThreshold {
        releaseTopCornerSlug(from: node, isLeft: true)
        return
      }
      if cornerCooldownRight <= 0 && node.rightEdge >= range.rightX - 10.0 && node.volume >= node.cornerPinThreshold {
        releaseTopCornerSlug(from: node, isLeft: false)
        return
      }
    }

    // 2. Heavy interior coalesced pool -> spill a drop downward onto the card's front glass face!
    if faceSpillCooldown <= 0 &&
      surfaceDrops.count < Self.maxSurfaceDrops &&
      node.volume >= node.faceSpillThreshold
    {
      let spillVol = min(4.8, max(2.6, node.volume * 0.42))
      node.volume = max(1.0, node.volume - spillVol)
      if !node.isMeniscus && node.spriteLayer == nil {
        let sp = CALayer()
        sp.contents = Self.glassDropSprite
        sp.opacity = 0.94
        cardFXLayer.addSublayer(sp)
        node.spriteLayer = sp
        updateSmallTopSprite(sp, node: node)
      }
      topMeniscusDirty = true
      faceSpillCooldown = max(0.8, 2.2 - Double(targetIntensity) * 1.2)
      spawnSlidingSurfaceDrop(at: CGPoint(x: node.x, y: 4.0), volume: spillVol)
    }
  }

  private func releaseTopCornerSlug(from node: TopEdgeNode, isLeft: Bool) {
    let range = cardTopRange()
    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))
    let minCd = max(0.55, 1.80 - Double(eff) * 1.15)
    let maxCd = max(1.15, 3.00 - Double(eff) * 1.70)

    let releaseVol = min(10.5, max(2.8, node.volume * CGFloat.random(in: 0.40...0.58)))
    let remaining = node.volume - releaseVol
    if remaining < 0.8 {
      if let idx = topNodes.firstIndex(where: { $0 === node }) {
        topNodes.remove(at: idx)
      }
      node.spriteLayer?.removeFromSuperlayer()
      node.spriteLayer = nil
    } else {
      node.volume = remaining
      node.x = isLeft ? min(range.rightX, node.x + 3.0) : max(range.leftX, node.x - 3.0)
      if !node.isMeniscus && node.spriteLayer == nil {
        let sp = CALayer()
        sp.contents = Self.glassDropSprite
        sp.opacity = 0.94
        cardFXLayer.addSublayer(sp)
        node.spriteLayer = sp
        updateSmallTopSprite(sp, node: node)
      }
    }
    topMeniscusDirty = true

    if isLeft {
      cornerCooldownLeft = Double.random(in: minCd...maxCd)
    } else {
      cornerCooldownRight = Double.random(in: minCd...maxCd)
    }
    launchTopCornerRollover(isLeft: isLeft, volume: releaseVol)
  }

  private func stepTopBorderEquilibrium(dt: CGFloat, eff: CGFloat) {
    if cornerCooldownLeft > 0 { cornerCooldownLeft = max(0, cornerCooldownLeft - CFTimeInterval(dt)) }
    if cornerCooldownRight > 0 { cornerCooldownRight = max(0, cornerCooldownRight - CFTimeInterval(dt)) }
    if faceSpillCooldown > 0 { faceSpillCooldown = max(0, faceSpillCooldown - CFTimeInterval(dt)) }

    guard !topNodes.isEmpty else { return }
    // Snapshot so mutations during release are safe
    let snapshot = topNodes
    for node in snapshot {
      guard topNodes.contains(where: { $0 === node }) else { continue }
      evaluateTopNodeEquilibrium(node)
    }
  }

  private func rebuildTopMeniscus() {
    let range = cardTopRange()
    let lobes = topNodes.filter { $0.isMeniscus }.map { node in
      OrganicLiquidMeniscus.Lobe(
        x: node.x,
        halfWidth: node.halfWidth,
        height: node.meniscusHeight,
        bulgeRatio: 0.0
      )
    }
    topMeniscus.rebuild(
      lobes: lobes,
      rangeLeft: range.leftX,
      rangeRight: range.rightX,
      cardHeight: bounds.height
    )
  }

  // MARK: - Section 4 & 5: Card Front Glass Surface Drops (Coalescence, Lens Refraction & Moisture Trails)

  private func landSurfaceDrop(at pt: CGPoint, volume addVol: CGFloat) {
    guard isCardEdge, bounds.width > 56, bounds.height > 48 else { return }

    // Coalesce if landing near an existing surface drop
    var best: SurfaceDrop?
    var bestDistSq: CGFloat = .greatestFiniteMagnitude
    for sd in surfaceDrops where !sd.isSliding {
      let dx = sd.x - pt.x
      let dy = sd.y - pt.y
      let d2 = dx * dx + dy * dy
      let reach = sd.visualRadius + 10.0
      if d2 <= reach * reach && d2 < bestDistSq {
        bestDistSq = d2
        best = sd
      }
    }

    if let target = best {
      let total = min(14.0, target.volume + addVol)
      target.x = (target.x * target.volume + pt.x * addVol) / max(0.01, target.volume + addVol)
      target.y = (target.y * target.volume + pt.y * addVol) / max(0.01, target.volume + addVol)
      target.volume = total
      target.age = 0

      animateQuickMergeBead(from: pt, to: CGPoint(x: target.x, y: target.y), size: 4.5)
      updateSurfaceDropVisual(target, animated: true)

      // Instant equilibrium recalculation: does combined mass overcome static surface friction?
      if target.volume >= target.pinThreshold {
        target.isSliding = true
        target.vy = 16.0 + target.volume * 3.5
        target.trailLastPt = CGPoint(x: target.x, y: target.y)
      }
      return
    }

    guard surfaceDrops.count < Self.maxSurfaceDrops else { return }
    createSurfaceDrop(at: pt, volume: addVol, startSliding: false)
  }

  private func spawnSlidingSurfaceDrop(at pt: CGPoint, volume: CGFloat) {
    guard surfaceDrops.count < Self.maxSurfaceDrops else { return }
    createSurfaceDrop(at: pt, volume: volume, startSliding: true)
  }

  private func createSurfaceDrop(at pt: CGPoint, volume: CGFloat, startSliding: Bool) {
    // Optical lens caustic halo layer positioned underneath the droplet (visible when large over text/icons)
    let halo = CALayer()
    halo.contents = Self.opticalLensSprite
    halo.opacity = 0.0
    cardFXLayer.addSublayer(halo)

    let dropLayer = CALayer()
    dropLayer.contents = Self.glassDropSprite
    dropLayer.opacity = 0.88
    cardFXLayer.addSublayer(dropLayer)

    let pinThreshold = CGFloat.random(in: 2.3...3.9)
    let sd = SurfaceDrop(
      x: pt.x,
      y: pt.y,
      volume: volume,
      pinThreshold: pinThreshold,
      layer: dropLayer,
      lensHaloLayer: halo
    )
    sd.isSliding = startSliding || (volume >= pinThreshold)
    sd.vy = sd.isSliding ? (18.0 + volume * 4.0) : 0.0

    updateSurfaceDropVisual(sd, animated: false)
    surfaceDrops.append(sd)
  }

  private func updateSurfaceDropVisual(_ sd: SurfaceDrop, animated: Bool) {
    let d = sd.baseDiameter
    let stretchY: CGFloat = sd.isSliding ? min(1.36, 1.06 + sd.vy / 260.0) : 1.04
    let squeezeX: CGFloat = 1.0 / sqrt(stretchY)
    let w = d * 0.98 * squeezeX
    let h = d * stretchY

    CATransaction.begin()
    CATransaction.setDisableActions(!animated)
    if animated { CATransaction.setAnimationDuration(0.16) }
    sd.layer.bounds = CGRect(x: 0, y: 0, width: w, height: h)
    sd.layer.position = CGPoint(x: sd.x, y: sd.y)

    // Optical lens distortion / refractive caustic glow under larger drops (>= 2.4) over card text/icons
    let lensStrength = max(0.0, min(1.0, (sd.volume - 2.0) / 4.5))
    sd.lensHaloLayer.bounds = CGRect(x: 0, y: 0, width: w * 1.48, height: h * 1.48)
    sd.lensHaloLayer.position = CGPoint(x: sd.x, y: sd.y + h * 0.06)
    sd.lensHaloLayer.opacity = Float(lensStrength * 0.72)
    CATransaction.commit()
  }

  private func stepSurfaceDrops(dt: CGFloat, eff: CGFloat, windLat: CGFloat) {
    guard !surfaceDrops.isEmpty else { return }
    let w = bounds.width
    let h = bounds.height
    let r = cardCornerRadius()

    // Age & gently evaporate oldest tiny resting droplet when surface is at capacity
    for sd in surfaceDrops where !sd.isSliding {
      sd.age += CFTimeInterval(dt)
    }
    if surfaceDrops.count >= Self.maxSurfaceDrops {
      if let stale = surfaceDrops
        .filter({ !$0.isSliding && $0.age > 12.0 && $0.volume < 1.8 })
        .max(by: { $0.age < $1.age })
      {
        if let idx = surfaceDrops.firstIndex(where: { $0 === stale }) {
          surfaceDrops.remove(at: idx)
        }
        let sLayer = stale.layer
        let hLayer = stale.lensHaloLayer
        sLayer.opacity = 0.0
        hLayer.opacity = 0.0
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak sLayer, weak hLayer] in
          sLayer?.removeFromSuperlayer()
          hLayer?.removeFromSuperlayer()
        }
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0.85
        fade.toValue = 0.0
        fade.duration = 2.0
        fade.fillMode = .both
        fade.isRemovedOnCompletion = false
        sLayer.add(fade, forKey: "surfEvap")
        CATransaction.commit()
      }
    }

    let snapshot = surfaceDrops
    for sd in snapshot {
      guard surfaceDrops.contains(where: { $0 === sd }) else { continue }
      guard sd.isSliding else { continue }

      // Gravity minus surface friction + gentle wind lateral push
      let maxVy = min(175.0, 38.0 + sd.volume * 13.5)
      let accel = 30.0 + sd.volume * 8.5
      sd.vy = min(maxVy, sd.vy + accel * dt)
      sd.vx = sd.vx * 0.90 + (windLat * 18.0 + CGFloat.random(in: -3.5...3.5)) * dt

      sd.x += sd.vx * dt
      sd.y += sd.vy * dt

      // Fast heavy slides leave a delicate evaporating residual moisture trail!
      let trailDist = hypot(sd.x - sd.trailLastPt.x, sd.y - sd.trailLastPt.y)
      if trailDist >= 11.0 && sd.vy > 44.0 && sd.volume >= 2.4 {
        spawnEvaporatingMoistureSegment(
          from: sd.trailLastPt,
          to: CGPoint(x: sd.x, y: sd.y),
          width: min(1.6, max(0.7, sd.baseDiameter * 0.14))
        )
        sd.trailLastPt = CGPoint(x: sd.x, y: sd.y)
      }

      // Sweep & coalesce with any smaller surface drop along the path!
      var victims: [SurfaceDrop] = []
      for other in surfaceDrops where other !== sd {
        let dx = other.x - sd.x
        let dy = other.y - sd.y
        let reach = sd.visualRadius + other.visualRadius + 3.5
        if (dx * dx + dy * dy) < (reach * reach) {
          victims.append(other)
        }
      }
      if !victims.isEmpty {
        for v in victims {
          if let idx = surfaceDrops.firstIndex(where: { $0 === v }) {
            surfaceDrops.remove(at: idx)
          }
          sd.volume = min(14.0, sd.volume + v.volume * 0.92)
          v.lensHaloLayer.removeAllAnimations()
          v.lensHaloLayer.removeFromSuperlayer()
          animateQuickMergeBead(
            from: CGPoint(x: v.x, y: v.y),
            to: CGPoint(x: sd.x, y: sd.y),
            size: v.baseDiameter
          )
          v.layer.removeAllAnimations()
          v.layer.removeFromSuperlayer()
        }
      }

      // 1. Perimeter latching: if blown to left/right edge, latch onto the side border!
      if sd.x <= 4.0 || sd.x >= w - 4.0 {
        let latchedLeft = sd.x <= 4.0
        let vol = sd.volume
        let clampedY = max(r, min(max(r, h - r), sd.y))
        removeSurfaceDrop(sd)
        spawnSideBead(isLeft: latchedLeft, startY: clampedY, volume: vol)
        continue
      }

      // 2. Reached bottom margin of card -> accumulate on bottom rim by surface tension!
      if sd.y >= h - 2.5 {
        let vol = sd.volume
        let landX = sd.x
        removeSurfaceDrop(sd)
        addBottomMarginWater(at: landX, volume: vol)
        continue
      }

      updateSurfaceDropVisual(sd, animated: false)
    }
  }

  private func removeSurfaceDrop(_ sd: SurfaceDrop) {
    if let idx = surfaceDrops.firstIndex(where: { $0 === sd }) {
      surfaceDrops.remove(at: idx)
    }
    sd.layer.removeAllAnimations()
    sd.layer.removeFromSuperlayer()
    sd.lensHaloLayer.removeAllAnimations()
    sd.lensHaloLayer.removeFromSuperlayer()
  }

  /// Delicate residual moisture segment that smoothly evaporates to 0 (model opacity = 0, zero pop).
  private func spawnEvaporatingMoistureSegment(from p0: CGPoint, to p1: CGPoint, width: CGFloat) {
    let seg = CAShapeLayer()
    let path = UIBezierPath()
    path.move(to: p0)
    path.addLine(to: p1)
    seg.path = path.cgPath
    seg.fillColor = nil
    seg.strokeColor = UIColor(red: 0.86, green: 0.95, blue: 1.0, alpha: 0.16).cgColor
    seg.lineWidth = width
    seg.lineCap = .round
    seg.opacity = 0.0
    cardFXLayer.addSublayer(seg)

    let dur = Double.random(in: 1.8...3.0)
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

  // MARK: - Side Perimeter Physics (Latching, Weight-Based Stopping, Cumulative Merge & Flow to Bottom Margin)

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
    rollLayer.bounds = CGRect(x: 0, y: 0, width: base * 0.96, height: base * 1.32)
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

  private func stepSideBeads(dt: CGFloat, eff: CGFloat) {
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
          width: 1.05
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
        // Instant equilibrium recalculation on side merge!
        let newPlan = computeSideSlidePlan(currentY: sb.y, volume: sb.volume)
        sb.reachesBottom = sb.reachesBottom || newPlan.reachesBottom
        sb.stopY = sb.reachesBottom ? bottomY : max(sb.stopY, newPlan.stopY)

        let nsz = sb.layerSize
        sb.layer.bounds = CGRect(x: 0, y: 0, width: nsz.width, height: nsz.height)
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
        let stretchY = min(1.32, 1.04 + sb.vy / 260.0)
        let squeezeX = 1.0 / sqrt(stretchY)
        sb.layer.position = CGPoint(x: sideX, y: sb.y)
        sb.layer.transform = CATransform3DMakeScale(squeezeX, stretchY, 1.0)
      }
    }
  }

  /// Guides a side-perimeter drop cleanly around the bottom 22pt rounded corner so it
  /// joins and accumulates along the card's bottom surface-tension margin!
  private func launchBottomCornerFeed(isLeft: Bool, volume: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 44 else { return }

    let r = cardCornerRadius()
    let offset: CGFloat = 1.2
    let arcRadius = r + offset
    let crawlInward = CGFloat.random(in: 4.0...min(36.0, max(6.0, w * 0.20)))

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
    let base = min(12.5, 2.7 * c + 1.5)
    let feedLayer = CALayer()
    feedLayer.contents = Self.glassDropSprite
    feedLayer.bounds = CGRect(x: 0, y: 0, width: base, height: base * 1.15)
    feedLayer.position = endPt
    feedLayer.opacity = 0.94
    cardFXLayer.addSublayer(feedLayer)

    let dur = max(0.32, min(0.70, Double(r * 1.5 + crawlInward) / 92.0))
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

  // MARK: - Section 4: Bottom Margin Surface-Tension Accumulation & Critical Mass Cascade Detachment

  private func addBottomMarginWater(at rawX: CGFloat, volume addVol: CGFloat) {
    guard isCardEdge, bounds.width > 48, bounds.height > 36 else { return }
    let range = cardTopRange()
    let x = max(range.leftX, min(range.rightX, rawX))

    // Coalesce with any nearby hanging pendant drop on the bottom margin
    var best: BottomPendantNode?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    for bn in bottomNodes {
      let dist = abs(bn.x - x)
      if dist <= bn.halfWidth + 10.0 && dist < bestDist {
        bestDist = dist
        best = bn
      }
    }

    if best == nil && bottomNodes.count >= Self.maxBottomNodes {
      for bn in bottomNodes {
        let dist = abs(bn.x - x)
        if dist < 44.0 && dist < bestDist {
          bestDist = dist
          best = bn
        }
      }
    }

    if let target = best {
      let total = min(18.0, target.volume + addVol)
      let weightedX = (target.x * target.volume + x * addVol) / max(0.01, target.volume + addVol)
      target.x = max(range.leftX, min(range.rightX, weightedX))
      target.volume = total
      if abs(target.x - x) > 2.0 {
        animateQuickMergeBead(
          from: CGPoint(x: x, y: bounds.height + 1.5),
          to: CGPoint(x: target.x, y: bounds.height + 2.0),
          size: 5.5
        )
      }
      coalesceBottomNodes(around: target)
    } else if bottomNodes.count < Self.maxBottomNodes {
      let node = BottomPendantNode(
        x: x,
        volume: addVol,
        criticalMass: CGFloat.random(in: 4.8...8.2)
      )
      bottomNodes.append(node)
      coalesceBottomNodes(around: node)
    }

    bottomMeniscusDirty = true
  }

  private func coalesceBottomNodes(around seed: BottomPendantNode) {
    let range = cardTopRange()
    var current = seed

    while true {
      var matchIdx: Int?
      for (idx, other) in bottomNodes.enumerated() {
        if other === current { continue }
        let touch = (current.halfWidth + other.halfWidth) * 0.90 + 3.0
        if abs(other.x - current.x) < touch {
          matchIdx = idx
          break
        }
      }
      guard let idx = matchIdx else { break }

      let other = bottomNodes[idx]
      let survivor = other.volume > current.volume ? other : current
      let absorbed = survivor === other ? current : other
      if let rIdx = bottomNodes.firstIndex(where: { $0 === absorbed }) {
        bottomNodes.remove(at: rIdx)
      }
      let total = min(18.0, survivor.volume + absorbed.volume)
      let weightedX = (survivor.x * survivor.volume + absorbed.x * absorbed.volume) / max(0.01, survivor.volume + absorbed.volume)
      survivor.x = max(range.leftX, min(range.rightX, weightedX))
      survivor.volume = total
      bottomMeniscusDirty = true
      current = survivor
    }
  }

  private func stepBottomMarginEquilibrium(dt: CGFloat, eff: CGFloat, windLat: CGFloat) {
    if bottomDetachCooldown > 0 {
      bottomDetachCooldown = max(0, bottomDetachCooldown - CFTimeInterval(dt))
    }
    guard bottomDetachCooldown <= 0, !bottomNodes.isEmpty else { return }

    // Find any bottom hanging drop whose accumulated mass exceeded critical surface-tension threshold!
    guard let heavy = bottomNodes
      .filter({ $0.volume >= $0.criticalMass })
      .max(by: { $0.volume < $1.volume })
    else { return }

    let detachX = heavy.x
    let detachY = bounds.height + heavy.pendantHeight * 0.65
    let dropVol = heavy.volume * 0.78
    let remnant = heavy.volume - dropVol

    if remnant < 0.7 {
      if let idx = bottomNodes.firstIndex(where: { $0 === heavy }) {
        bottomNodes.remove(at: idx)
      }
    } else {
      heavy.volume = remnant
    }
    bottomMeniscusDirty = true
    bottomDetachCooldown = max(0.35, 1.05 - Double(eff) * 0.55)

    detachAndFall(
      from: CGPoint(x: detachX, y: detachY),
      volume: dropVol,
      windLat: windLat,
      isSnow: false
    )
  }

  private func rebuildBottomMeniscus() {
    let range = cardTopRange()
    let lobes = bottomNodes.map { bn in
      OrganicLiquidMeniscus.Lobe(
        x: bn.x,
        halfWidth: bn.halfWidth,
        height: bn.pendantHeight,
        bulgeRatio: bn.bulgeRatio
      )
    }
    bottomMeniscus.rebuild(
      lobes: lobes,
      rangeLeft: range.leftX,
      rangeRight: range.rightX,
      cardHeight: bounds.height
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

  // MARK: - Section 4 & 5: Wind-Tilted Cascade Fall & Card-to-Card Handoff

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

      // Project lateral wind drift over the fall height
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
      fallLayer.bounds = CGRect(x: 0, y: 0, width: base * 0.90, height: base * 1.44)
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

      // Wind-bent gravity arc to exact landing spot on card below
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
      // No card below -> free fall bent by real lateral wind, smoothly evaporating to 0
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

  /// Receives a cascading water drop or snow clump from an upper card.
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

    // 8. 3-plane active rain emitter (dynamically tilted by real UI windX, ZERO static background dots!)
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

    // 9. 3-plane active snow emitter (dynamically drifted by real UI windX)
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

    // 11. Card-edge & card-surface layers (active ONLY when isCardEdge == true)
    topMeniscus.container.isHidden = true
    layer.addSublayer(topMeniscus.container)

    bottomMeniscus.container.isHidden = true
    layer.addSublayer(bottomMeniscus.container)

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

  /// Dynamically inclines active sky rain & snow emitters in the real lateral wind direction.
  private func applyWindToSkyEmitters() {
    // On iOS CAEmitterLayer, .pi = straight down (+y), .pi/2 = right (+x).
    // Subtracting windSlant tilts particles toward +x when targetWindX > 0, and -x when < 0.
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
    topMeniscus.container.isHidden = hideCard
    bottomMeniscus.container.isHidden = hideCard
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
      topMeniscus.container.opacity = isRain ? 1.0 : 0.0
      bottomMeniscus.container.opacity = isRain ? 1.0 : 0.0
      cardSnowCapLayer.opacity = isSnow ? 1.0 : 0.0

      CATransaction.commit()
      lightningLayer.removeAnimation(forKey: "stormFlash")
      lightningLayer.opacity = 0
      updateSimulationDriver()
      return
    }

    topMeniscus.container.opacity = 0
    bottomMeniscus.container.opacity = 0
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

    // Active falling rain streaks scaled strictly by mm/h & wind-angled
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

  // MARK: - Procedural Offscreen Particle & Optical Lens Sprites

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

  /// Photorealistic translucent glass water droplet (un-stretched natural bead).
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

    // 1. Soft dark contact shadow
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

    // 2. Clip to droplet ellipse
    ctx.saveGState()
    let dropPath = CGPath(ellipseIn: dropRect, transform: nil)
    ctx.addPath(dropPath)
    ctx.clip()

    // 3. Refractive body gradient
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

    // 4. Lower caustic focal crescent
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
      let sc = CGPoint(x: s * 0.38, y: s * 0.69)
      ctx.drawRadialGradient(specGrad, startCenter: sc, startRadius: 0, endCenter: sc, endRadius: s * 0.11, options: [])
    }

    // 6. Subtle lower-right secondary glint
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

    // 7. Delicate luminous glass rim
    ctx.addPath(dropPath)
    ctx.setStrokeColor(UIColor(red: 0.88, green: 0.96, blue: 1.0, alpha: 0.34).cgColor)
    ctx.setLineWidth(max(1.0, s * 0.02))
    ctx.strokePath()

    return ctx.makeImage()
  }

  /// Subtle convex-lens caustic halo rendered underneath larger droplets sliding over card text/icons.
  private static func makeOpticalLensSprite(size: Int) -> CGImage? {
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

    let center = CGPoint(x: s * 0.5, y: s * 0.5)
    // Outer soft refractive shadow ring + bright inner convex focal caustic
    if let lensGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 0.88, green: 0.96, blue: 1.0, alpha: 0.26).cgColor,
        UIColor(red: 0.72, green: 0.88, blue: 1.0, alpha: 0.10).cgColor,
        UIColor(red: 0.02, green: 0.05, blue: 0.12, alpha: 0.28).cgColor,
        UIColor(red: 0.02, green: 0.05, blue: 0.12, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.0, 0.45, 0.72, 1.0]
    ) {
      ctx.drawRadialGradient(lensGrad, startCenter: center, startRadius: 0, endCenter: center, endRadius: s * 0.48, options: [])
    }

    return ctx.makeImage()
  }
}
