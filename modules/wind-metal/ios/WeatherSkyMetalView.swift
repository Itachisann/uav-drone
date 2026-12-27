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
  private var lastLowPowerCheck: CFTimeInterval = 0
  private var isLowPowerActive: Bool = false

  /// Per-frame snapshot of active card views so spatial lookups (`findCardBelow`, `findGapAbove`)
  /// avoid allocating `NSHashTable.allObjects` or calling `UIView.convert` hundreds of times/frame.
  fileprivate private(set) var frameCardSnapshot: [WeatherSkyMetalView] = []
  fileprivate private(set) var frameTimestamp: CFTimeInterval = 0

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
    isLowPowerActive = ProcessInfo.processInfo.isLowPowerModeEnabled
    applyFrameRateRange(to: link, lowPower: isLowPowerActive)
    lastTimestamp = 0
    lastLowPowerCheck = 0
    link.add(to: .main, forMode: .common)
    displayLink = link
  }

  private func applyFrameRateRange(to link: CADisplayLink, lowPower: Bool) {
    if #available(iOS 15.0, *) {
      if lowPower {
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 20, maximum: 30, preferred: 30)
      } else {
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60)
      }
    }
  }

  private func stop() {
    displayLink?.invalidate()
    displayLink = nil
    lastTimestamp = 0
    frameCardSnapshot.removeAll()
  }

  @objc private func onFrame(_ link: CADisplayLink) {
    let active = views.allObjects
    if active.isEmpty {
      stop()
      return
    }

    let now = link.timestamp
    if now - lastLowPowerCheck >= 2.0 {
      lastLowPowerCheck = now
      let lp = ProcessInfo.processInfo.isLowPowerModeEnabled
      if lp != isLowPowerActive {
        isLowPowerActive = lp
        applyFrameRateRange(to: link, lowPower: lp)
      }
    }

    let dt: CGFloat
    if lastTimestamp == 0 {
      dt = 1.0 / 60.0
    } else {
      dt = CGFloat(max(0.004, min(0.05, now - lastTimestamp)))
    }
    lastTimestamp = now
    frameTimestamp = now

    // Single pass: compute each card's windowFrame ONCE per frame (instead of O(N*drops) converts!)
    frameCardSnapshot.removeAll(keepingCapacity: true)
    defer { frameCardSnapshot.removeAll(keepingCapacity: true) }
    for view in active {
      if view.refreshCachedWindowFrame(at: now) {
        frameCardSnapshot.append(view)
      }
    }

    for view in frameCardSnapshot {
      view.stepFrame(dt: dt, now: now)
    }
  }
}

/// Apple Weather-style native CoreAnimation sky & border-only liquid physics renderer.
/// - Background sky (`!isCardEdge`): zero static background droplets — only active wind-driven
///   rain/snow, sky palette, clouds, fog, stars, and storm lightning on the Render Server.
/// - Card borders (`isCardEdge`): water lives strictly on card perimeters (top border,
///   rounded corners, left/right side borders, bottom hanging margin, and cascading falls
///   between cards — NEVER inside the card body).
/// - Every droplet and coalesced puddle is rendered as ONE single seamless photorealistic
///   glass-water entity (never overlapping circles, never flat strokes, never stretched),
///   with size, shape, formation speed, and fall velocity driven directly by rain intensity.
public final class WeatherSkyMetalView: ExpoView {
  // MARK: - Sky Layers (active when !isCardEdge)
  private let skyGradient = CAGradientLayer()
  private let twilightGradient = CAGradientLayer()
  private let celestialLayer = CALayer()
  private let moonGlowLayer = CALayer()
  private let moonLayer = CALayer()
  private let vignetteLayer = CAGradientLayer()
  private let lightningLayer = CALayer()

  private let starsEmitter = CAEmitterLayer()
  private let cloudsEmitter = CAEmitterLayer()
  private let fogEmitter = CAEmitterLayer()
  private let rainEmitter = CAEmitterLayer()
  private let snowEmitter = CAEmitterLayer()

  // MARK: - Card-Border Layers (active ONLY when isCardEdge == true)
  private let cardFXLayer = CALayer()

  // Weak registry of active card-edge views for card-to-card cascade physics
  private static let cardEdgeRegistry = NSHashTable<WeatherSkyMetalView>.weakObjects()

  // MARK: - Photorealistic Single-Entity Liquid Models

  /// Single unified liquid bead / coalesced puddle resting on the TOP card rim.
  /// Rendered as ONE seamless photorealistic glass-water sprite whose native geometry
  /// upgrades organically as drops coalesce into it (micro bead -> plump sessile dome ->
  /// heavy gocciolona -> unified undulating coagulo -> wide rim pool), with anchored
  /// rim-hugging scale bounce on every impact and merge.
  private final class TopBorderEntity {
    var x: CGFloat
    var volume: CGFloat
    let cornerPinThreshold: CGFloat
    var cornerAge: CFTimeInterval = 0
    let cornerReleaseDelay: CFTimeInterval
    let shapeVariant: Int // 0 or 1 for natural left/right organic asymmetry
    let sizeJitter: CGFloat
    var currentTier: Int = -1

    let layer = CALayer()

    init(
      x: CGFloat,
      volume: CGFloat,
      cornerPinThreshold: CGFloat
    ) {
      self.x = x
      self.volume = volume
      self.cornerPinThreshold = cornerPinThreshold
      self.cornerReleaseDelay = Double.random(in: 0.45...2.40)
      self.shapeVariant = Int.random(in: 0...1)
      self.sizeJitter = CGFloat.random(in: 0.94...1.07)

      // Anchor right at the bottom contact edge so scale jiggle stays locked to the glass border
      layer.anchorPoint = CGPoint(x: 0.5, y: 0.89)
      layer.opacity = 0.97
      layer.contentsGravity = .resize
    }

    var tier: Int {
      if volume < 1.15 { return 0 }      // delicate tiny micro-bead
      if volume < 3.10 { return 1 }      // medium plump sessile drop
      if volume < 8.40 { return 2 }      // GIANT heavy gocciolona dome
      if volume < 15.0 { return 3 }      // giant unified organic coagulo
      return 4                            // extra-wide heavy undulating rim pool
    }

    /// Natural physical dimensions matched to each unified sprite's native aspect ratio
    /// (zero artificial horizontal stretching!), spanning delicate tiny beads to giant drops.
    var layerSize: CGSize {
      let v = max(0.25, min(26.0, volume))
      let j = sizeJitter
      switch tier {
      case 0:
        // Delicate tiny bead: 4.2..7.6 pt wide, 3.7..6.7 pt tall (native ~1.14:1)
        let t = (v - 0.25) / 0.90
        let w = (4.2 + 3.4 * t) * j
        return CGSize(width: w, height: w / 1.14)
      case 1:
        // Medium sessile dome: 8.8..14.4 pt wide, 6.9..11.2 pt tall (native ~1.28:1)
        let t = (v - 1.15) / 1.95
        let w = (8.8 + 5.6 * t) * j
        return CGSize(width: w, height: w / 1.28)
      case 2:
        // GIANT plump gocciolona: 16.2..27.0 pt wide, 11.4..18.2 pt tall (native ~1.48:1)
        let t = (v - 3.10) / 5.30
        let w = (16.2 + 10.8 * t) * j
        return CGSize(width: w, height: (11.4 + 6.8 * t) * j)
      case 3:
        // Giant unified organic coagulo: 28.0..39.5 pt wide, 15.2..19.4 pt tall (native ~1.95:1)
        let t = (v - 8.40) / 6.60
        let w = (28.0 + 11.5 * t) * j
        return CGSize(width: w, height: (15.2 + 4.2 * t) * j)
      default:
        // Extra-wide heavy undulating rim pool: 40.5..54.0 pt wide, 17.5..21.2 pt tall (native ~2.45:1)
        let t = min(1.0, (v - 15.0) / 11.0)
        let w = (40.5 + 13.5 * t) * j
        return CGSize(width: w, height: (17.5 + 3.7 * t) * j)
      }
    }

    var visualHalfWidth: CGFloat {
      return layerSize.width * 0.43
    }

    var leftEdge: CGFloat { x - visualHalfWidth }
    var rightEdge: CGFloat { x + visualHalfWidth }

    func spriteImage() -> CGImage? {
      switch tier {
      case 0:
        return WeatherSkyMetalView.sessileMicroSprite
      case 1:
        return shapeVariant == 0 ? WeatherSkyMetalView.sessileMediumASprite : WeatherSkyMetalView.sessileMediumBSprite
      case 2:
        return shapeVariant == 0 ? WeatherSkyMetalView.sessileLargeASprite : WeatherSkyMetalView.sessileLargeBSprite
      case 3:
        return shapeVariant == 0 ? WeatherSkyMetalView.coaguloWideASprite : WeatherSkyMetalView.coaguloWideBSprite
      default:
        return shapeVariant == 0 ? WeatherSkyMetalView.coaguloPoolASprite : WeatherSkyMetalView.coaguloPoolBSprite
      }
    }

    func applyLayout(animated: Bool) {
      let targetTier = tier
      let sz = layerSize
      let changedTier = targetTier != currentTier

      CATransaction.begin()
      if animated {
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.22)
      } else {
        CATransaction.setDisableActions(true)
      }

      if changedTier {
        currentTier = targetTier
        if animated {
          let cross = CABasicAnimation(keyPath: "contents")
          cross.duration = 0.16
          layer.add(cross, forKey: "tierMorph")
        }
        layer.contents = spriteImage()
      }

      layer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
      layer.position = CGPoint(x: x, y: 0.7)
      CATransaction.commit()
    }

    func playMergeJiggle(strong: Bool = false) {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = strong ? [1.0, 1.28, 0.86, 1.09, 1.0] : [1.0, 1.20, 0.90, 1.06, 1.0]
      sx.keyTimes = [0.0, 0.25, 0.54, 0.80, 1.0]
      sx.duration = strong ? 0.38 : 0.32

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = strong ? [1.0, 0.70, 1.24, 0.92, 1.0] : [1.0, 0.78, 1.16, 0.95, 1.0]
      sy.keyTimes = [0.0, 0.25, 0.54, 0.80, 1.0]
      sy.duration = strong ? 0.38 : 0.32

      layer.add(sx, forKey: "jiggleX")
      layer.add(sy, forKey: "jiggleY")
    }

    func playLandingPop() {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = [0.42, 1.26, 0.89, 1.06, 1.0]
      sx.keyTimes = [0.0, 0.32, 0.62, 0.84, 1.0]
      sx.duration = 0.28

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = [1.42, 0.72, 1.14, 0.95, 1.0]
      sy.keyTimes = [0.0, 0.32, 0.62, 0.84, 1.0]
      sy.duration = 0.28

      layer.add(sx, forKey: "popX")
      layer.add(sy, forKey: "popY")
    }
  }

  /// Discrete drop of ANY size (tiny, medium, or giant) continuously gliding down
  /// the outer LEFT or RIGHT vertical perimeter of a card — NEVER stops stuck mid-edge!
  /// Uses dedicated side-hugging meniscus sprites (flat inner face kissing the vertical glass edge,
  /// rounded gravity-sagged outer belly — never a pointy free-falling raindrop).
  private final class SideBead {
    let isLeft: Bool
    var y: CGFloat
    var volume: CGFloat
    let layer: CALayer
    var vy: CGFloat
    var fallsOffSide: Bool
    var detachY: CGFloat
    var lastTrailY: CGFloat

    init(
      isLeft: Bool,
      y: CGFloat,
      volume: CGFloat,
      layer: CALayer,
      vy: CGFloat,
      fallsOffSide: Bool,
      detachY: CGFloat
    ) {
      self.isLeft = isLeft
      self.y = y
      self.volume = volume
      self.layer = layer
      self.vy = vy
      self.fallsOffSide = fallsOffSide
      self.detachY = detachY
      self.lastTrailY = y

      // Anchor right on the flat inner vertical contact edge so it hugs the OUTSIDE of the card rim
      layer.anchorPoint = isLeft ? CGPoint(x: 0.89, y: 0.5) : CGPoint(x: 0.11, y: 0.5)
      layer.contentsGravity = .resize
    }

    var layerSize: CGSize {
      return WeatherSkyMetalView.sideBeadSize(for: volume)
    }

    var visualHeight: CGFloat {
      return layerSize.height * 0.82
    }

    func updateSprite() {
      layer.contents = WeatherSkyMetalView.sideBeadSprite(isLeft: isLeft, volume: volume)
    }
  }

  /// Single unified photorealistic hanging drop clinging to the BOTTOM lip of a card.
  /// Anchored right at the card's bottom glass edge (`anchorPoint = (0.5, 0.08)`).
  /// Always uses a hanging conformation (flat upper adhesion foot hugging the underside of the card):
  /// hanging bead -> wide coalesced hanging cushion -> swollen sagging bulb -> stretched liquid neck.
  /// Bridges & fuses INSTANTLY if its lower tip contacts a drop/coagulo on the card below!
  private final class BottomPendantDrop {
    var x: CGFloat
    var volume: CGFloat
    let criticalMass: CGFloat
    var hangAge: CFTimeInterval = 0
    var detachDelay: CFTimeInterval
    var isNecking: Bool = false
    var neckProgress: CGFloat = 0.0
    let neckDuration: CGFloat
    var currentStage: Int = -1

    let layer = CALayer()

    init(
      x: CGFloat,
      volume: CGFloat,
      criticalMass: CGFloat,
      eff: CGFloat
    ) {
      self.x = x
      self.volume = volume
      self.criticalMass = criticalMass
      // Larger drops & heavier rain detach sooner; smaller hanging drops still elongate & fall after a few seconds
      let massFactor = max(0.32, 1.25 - min(1.0, volume / 7.0) * 0.78)
      let intensityFactor = 1.0 / (0.65 + Double(eff) * 0.85)
      self.detachDelay = Double.random(in: 2.2...5.6) * Double(massFactor) * intensityFactor
      self.neckDuration = CGFloat.random(in: 0.60...1.05)

      layer.anchorPoint = CGPoint(x: 0.5, y: 0.08)
      layer.opacity = 0.97
      layer.contentsGravity = .resize
    }

    var stage: Int {
      if isNecking && neckProgress >= 0.34 { return 3 } // stretched liquid neck about to snap off!
      if isNecking { return 2 }                          // swollen heavy sagging bulb entering necking
      if volume >= 2.8 { return 1 }                      // wide hanging coalesced cushion hugging underside
      return 0                                           // small/medium hanging meniscus bead
    }

    var layerSize: CGSize {
      let v = max(0.30, min(18.0, volume))
      let c = CGFloat(pow(Double(v), 0.42))
      let baseW = min(19.0, 4.8 * c + 2.2)
      switch stage {
      case 0:
        // Small/medium hanging meniscus hugging the bottom rim (wider than tall — true hanging bead!)
        return CGSize(width: baseW * 1.18, height: baseW * 0.88)
      case 1:
        // Wide coalesced hanging cushion clinging under the bottom glass edge
        return CGSize(width: min(28.0, baseW * 1.48), height: min(14.5, baseW * 0.92))
      case 2:
        // Heavy swollen hanging bulb pulling downward as necking starts
        let sag = 1.0 + neckProgress * 0.35
        return CGSize(width: baseW * (1.06 - neckProgress * 0.10), height: baseW * 1.22 * sag)
      default:
        // Visibly elongated hanging liquid neck right before snapping off!
        let p = max(0.0, min(1.0, (neckProgress - 0.34) / 0.66))
        let w = baseW * (0.94 - p * 0.14)
        let h = baseW * (1.62 + p * 0.66)
        return CGSize(width: w, height: h)
      }
    }

    var visualHalfWidth: CGFloat {
      return layerSize.width * 0.44
    }

    var tipOffsetY: CGFloat {
      return layerSize.height * 0.86
    }

    func spriteImage() -> CGImage? {
      switch stage {
      case 0: return WeatherSkyMetalView.pendantBeadSprite
      case 1: return WeatherSkyMetalView.pendantWideSprite
      case 2: return WeatherSkyMetalView.pendantSwollenSprite
      default: return WeatherSkyMetalView.pendantNeckingSprite
      }
    }

    func applyLayout(cardHeight: CGFloat, animated: Bool) {
      let targetStage = stage
      let sz = layerSize
      let stageChanged = targetStage != currentStage

      CATransaction.begin()
      if animated {
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.22)
      } else {
        CATransaction.setDisableActions(true)
      }

      if stageChanged {
        currentStage = targetStage
        if animated {
          let cross = CABasicAnimation(keyPath: "contents")
          cross.duration = 0.18
          layer.add(cross, forKey: "pendStage")
        }
        layer.contents = spriteImage()
      }

      layer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
      layer.position = CGPoint(x: x, y: cardHeight - 0.7)
      CATransaction.commit()
    }

    func playSwellWobble(strong: Bool = false) {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = strong ? [1.0, 0.80, 1.18, 0.94, 1.0] : [1.0, 0.86, 1.12, 0.96, 1.0]
      sx.keyTimes = [0.0, 0.26, 0.54, 0.80, 1.0]
      sx.duration = 0.34

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = strong ? [1.0, 1.34, 0.84, 1.10, 1.0] : [1.0, 1.24, 0.88, 1.06, 1.0]
      sy.keyTimes = [0.0, 0.26, 0.54, 0.80, 1.0]
      sy.duration = 0.34

      layer.add(sx, forKey: "pendSX")
      layer.add(sy, forKey: "pendSY")
    }
  }

  /// Single unified photorealistic snow puff / coalesced snowdrift resting strictly on the TOP
  /// card rim (snow NEVER slides down side borders and NEVER hangs on the bottom edge).
  /// Mirrors `TopBorderEntity` principles identically: starts empty, builds non-uniformly from
  /// falling flakes of varying sizes, and upgrades seamlessly as neighbors coagulate together!
  private final class TopSnowEntity {
    var x: CGFloat
    var volume: CGFloat
    let shapeVariant: Int // 0 or 1 for natural left/right organic asymmetry
    let sizeJitter: CGFloat
    var currentTier: Int = -1
    var shedAge: CFTimeInterval = 0

    let layer = CALayer()

    init(x: CGFloat, volume: CGFloat) {
      self.x = x
      self.volume = volume
      self.shapeVariant = Int.random(in: 0...1)
      self.sizeJitter = CGFloat.random(in: 0.93...1.08)

      // Anchor right on the glass top contact lip so cushion settle bounces stay locked to the edge
      layer.anchorPoint = CGPoint(x: 0.5, y: 0.88)
      layer.opacity = 0.97
      layer.contentsGravity = .resize
    }

    var tier: Int {
      if volume < 1.15 { return 0 }      // crisp tiny snow grain / micro-tuft
      if volume < 3.10 { return 1 }      // small soft snow puff
      if volume < 8.40 { return 2 }      // chunky pillowy snow mound
      if volume < 15.0 { return 3 }      // coalesced organic asymmetric snowdrift
      return 4                            // lush wide wind-sculpted snow bank
    }

    /// Natural physical dimensions matched to each unified snow sprite's native aspect ratio
    /// (zero flat bars, zero artificial stretching!).
    var layerSize: CGSize {
      let v = max(0.25, min(26.0, volume))
      let j = sizeJitter
      switch tier {
      case 0:
        let t = (v - 0.25) / 0.90
        let w = (4.2 + 3.2 * t) * j
        return CGSize(width: w, height: w / 1.22)
      case 1:
        let t = (v - 1.15) / 1.95
        let w = (8.6 + 5.6 * t) * j
        return CGSize(width: w, height: w / 1.38)
      case 2:
        let t = (v - 3.10) / 5.30
        let w = (16.0 + 10.6 * t) * j
        return CGSize(width: w, height: (10.4 + 6.0 * t) * j)
      case 3:
        let t = (v - 8.40) / 6.60
        let w = (27.5 + 11.5 * t) * j
        return CGSize(width: w, height: (13.6 + 4.2 * t) * j)
      default:
        let t = min(1.0, (v - 15.0) / 11.0)
        let w = (40.0 + 14.0 * t) * j
        return CGSize(width: w, height: (16.0 + 3.8 * t) * j)
      }
    }

    var visualHalfWidth: CGFloat {
      return layerSize.width * 0.44
    }

    func spriteImage() -> CGImage? {
      switch tier {
      case 0:
        return WeatherSkyMetalView.snowMicroSprite
      case 1:
        return shapeVariant == 0 ? WeatherSkyMetalView.snowSmallASprite : WeatherSkyMetalView.snowSmallBSprite
      case 2:
        return shapeVariant == 0 ? WeatherSkyMetalView.snowMediumASprite : WeatherSkyMetalView.snowMediumBSprite
      case 3:
        return shapeVariant == 0 ? WeatherSkyMetalView.snowDriftASprite : WeatherSkyMetalView.snowDriftBSprite
      default:
        return shapeVariant == 0 ? WeatherSkyMetalView.snowBankASprite : WeatherSkyMetalView.snowBankBSprite
      }
    }

    func applyLayout(animated: Bool) {
      let targetTier = tier
      let sz = layerSize
      let changedTier = targetTier != currentTier

      CATransaction.begin()
      if animated {
        CATransaction.setDisableActions(false)
        CATransaction.setAnimationDuration(0.26)
      } else {
        CATransaction.setDisableActions(true)
      }

      if changedTier {
        currentTier = targetTier
        if animated {
          let cross = CABasicAnimation(keyPath: "contents")
          cross.duration = 0.20
          layer.add(cross, forKey: "snowTierMorph")
        }
        layer.contents = spriteImage()
      }

      layer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
      layer.position = CGPoint(x: x, y: 0.9)
      CATransaction.commit()
    }

    /// Soft pillowy cushion compression when fresh snowflakes or neighbor drifts coagulate
    func playMergeJiggle(strong: Bool = false) {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = strong ? [1.0, 1.18, 0.94, 1.04, 1.0] : [1.0, 1.12, 0.96, 1.02, 1.0]
      sx.keyTimes = [0.0, 0.30, 0.62, 0.84, 1.0]
      sx.duration = strong ? 0.36 : 0.30

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = strong ? [1.0, 0.80, 1.14, 0.97, 1.0] : [1.0, 0.86, 1.09, 0.98, 1.0]
      sy.keyTimes = [0.0, 0.30, 0.62, 0.84, 1.0]
      sy.duration = strong ? 0.36 : 0.30

      layer.add(sx, forKey: "snowJiggleX")
      layer.add(sy, forKey: "snowJiggleY")
    }

    /// Feathery landing puff settle when a new snow grain lands on a bare top-edge spot
    func playLandingPop() {
      let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
      sx.values = [0.45, 1.18, 0.95, 1.0]
      sx.keyTimes = [0.0, 0.38, 0.72, 1.0]
      sx.duration = 0.26

      let sy = CAKeyframeAnimation(keyPath: "transform.scale.y")
      sy.values = [1.28, 0.82, 1.05, 1.0]
      sy.keyTimes = [0.0, 0.38, 0.72, 1.0]
      sy.duration = 0.26

      layer.add(sx, forKey: "snowPopX")
      layer.add(sy, forKey: "snowPopY")
    }
  }

  // MARK: - Simulation Limits & State
  private static let maxTopEntities = 22
  private static let maxTopSnowEntities = 22
  private static let maxBottomDrops = 9
  private static let maxActiveRollovers = 5

  private var topEntities: [TopBorderEntity] = []
  private var sideBeads: [SideBead] = []
  private var bottomDrops: [BottomPendantDrop] = []
  private var snowEntities: [TopSnowEntity] = []

  private var cornerCooldownLeft: CFTimeInterval = 0
  private var cornerCooldownRight: CFTimeInterval = 0
  private var bottomDetachCooldown: CFTimeInterval = 0
  private var snowShedCooldown: CFTimeInterval = 0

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
  private var targetMoonPhase: CGFloat = WeatherSkyMetalView.currentAstronomicalMoonPhase()
  private var renderedMoonPhaseBucket: Int = -1
  private var targetIntensity: CGFloat = 0.55
  private var targetWindX: CGFloat = -0.15
  private var targetGustFactor: CGFloat = 0.15
  private var isCardEdge: Bool = false
  private var isExternallyPaused: Bool = false
  private var hasLaidOutBounds: Bool = false
  private var isRegisteredInDriver: Bool = false

  // Per-frame cached window geometry (refreshed once/frame by WeatherDisplayLinkDriver)
  fileprivate var cachedWindowFrame: CGRect = .null
  fileprivate var cachedWindowFrameStamp: CFTimeInterval = -1
  fileprivate var cachedIsNearViewport: Bool = false

  // Cached procedural sprites (created once, shared across all views)
  private static let snowSprite: CGImage? = makeRadialSprite(size: 16, innerAlpha: 1.0, falloffPower: 1.8)
  private static let starSprite: CGImage? = makeRadialSprite(size: 8, innerAlpha: 1.0, falloffPower: 2.2)
  private static let cloudSprite: CGImage? = makeRadialSprite(size: 128, innerAlpha: 0.34, falloffPower: 2.1)
  private static let haloSprite: CGImage? = makeRadialSprite(size: 256, innerAlpha: 0.55, falloffPower: 2.6)
  private static let moonHaloSprite: CGImage? = makeTintedRadialSprite(
    size: 256,
    r: 0.76,
    g: 0.87,
    b: 1.0,
    innerAlpha: 0.44,
    falloffPower: 2.25
  )
  private static var moonSpriteCache: [Int: CGImage] = [:]
  private static let rainSprite: CGImage? = makeRainStreakSprite(width: 4, height: 52)

  // Unified single-entity photorealistic glass-water sprites (top sessile domes & organic coaguli)
  private static let sessileMicroSprite: CGImage? = makeSessileSprite(width: 72, height: 64, style: .micro, flipX: false)
  private static let sessileMediumASprite: CGImage? = makeSessileSprite(width: 96, height: 74, style: .medium, flipX: false)
  private static let sessileMediumBSprite: CGImage? = makeSessileSprite(width: 96, height: 74, style: .medium, flipX: true)
  private static let sessileLargeASprite: CGImage? = makeSessileSprite(width: 132, height: 86, style: .large, flipX: false)
  private static let sessileLargeBSprite: CGImage? = makeSessileSprite(width: 132, height: 86, style: .large, flipX: true)
  private static let coaguloWideASprite: CGImage? = makeSessileSprite(width: 184, height: 86, style: .coagulo, flipX: false)
  private static let coaguloWideBSprite: CGImage? = makeSessileSprite(width: 184, height: 86, style: .coagulo, flipX: true)
  private static let coaguloPoolASprite: CGImage? = makeSessileSprite(width: 240, height: 88, style: .pool, flipX: false)
  private static let coaguloPoolBSprite: CGImage? = makeSessileSprite(width: 240, height: 88, style: .pool, flipX: true)

  // Unified single-entity photorealistic snow sprites (top-edge puffs & coalesced uneven snowdrifts)
  private static let snowMicroSprite: CGImage? = makeTopSnowSprite(width: 72, height: 60, style: .micro, flipX: false)
  private static let snowSmallASprite: CGImage? = makeTopSnowSprite(width: 96, height: 70, style: .small, flipX: false)
  private static let snowSmallBSprite: CGImage? = makeTopSnowSprite(width: 96, height: 70, style: .small, flipX: true)
  private static let snowMediumASprite: CGImage? = makeTopSnowSprite(width: 132, height: 82, style: .medium, flipX: false)
  private static let snowMediumBSprite: CGImage? = makeTopSnowSprite(width: 132, height: 82, style: .medium, flipX: true)
  private static let snowDriftASprite: CGImage? = makeTopSnowSprite(width: 184, height: 86, style: .drift, flipX: false)
  private static let snowDriftBSprite: CGImage? = makeTopSnowSprite(width: 184, height: 86, style: .drift, flipX: true)
  private static let snowBankASprite: CGImage? = makeTopSnowSprite(width: 240, height: 88, style: .bank, flipX: false)
  private static let snowBankBSprite: CGImage? = makeTopSnowSprite(width: 240, height: 88, style: .bank, flipX: true)

  // Crystalline & fluffy falling snowflake sprites by mass (fine grain -> crystal flake -> heavy wet clump)
  private static let fallingSnowSmallSprite: CGImage? = makeFallingSnowSprite(size: 40, style: .small)
  private static let fallingSnowMediumSprite: CGImage? = makeFallingSnowSprite(size: 64, style: .medium)
  private static let fallingSnowHeavySprite: CGImage? = makeFallingSnowSprite(size: 84, style: .heavy)

  // Dedicated side-edge clinging meniscus sprites (flat inner vertical edge kissing the glass rim!)
  private static let sideLeftSmallSprite: CGImage? = makeSideClingSprite(width: 64, height: 84, isLeft: true, heavy: false)
  private static let sideLeftHeavySprite: CGImage? = makeSideClingSprite(width: 76, height: 124, isLeft: true, heavy: true)
  private static let sideRightSmallSprite: CGImage? = makeSideClingSprite(width: 64, height: 84, isLeft: false, heavy: false)
  private static let sideRightHeavySprite: CGImage? = makeSideClingSprite(width: 76, height: 124, isLeft: false, heavy: true)

  // Softly-rounded free-falling raindrop shapes by size (never sharp cartoon needle tips)
  private static let dropSmallSprite: CGImage? = makeFallingDropSprite(width: 64, height: 70, style: .small)
  private static let dropMediumSprite: CGImage? = makeFallingDropSprite(width: 70, height: 88, style: .medium)
  private static let dropHeavySprite: CGImage? = makeFallingDropSprite(width: 82, height: 112, style: .heavy)

  // Hanging bottom-lip sprites (hanging bead -> wide clinging cushion -> swollen -> elongating neck!)
  private static let pendantBeadSprite: CGImage? = makePendantSprite(width: 86, height: 70, style: .bead)
  private static let pendantWideSprite: CGImage? = makePendantSprite(width: 132, height: 74, style: .wide)
  private static let pendantSwollenSprite: CGImage? = makePendantSprite(width: 86, height: 108, style: .swollen)
  private static let pendantNeckingSprite: CGImage? = makePendantSprite(width: 82, height: 152, style: .necking)

  private static func sideBeadSprite(isLeft: Bool, volume: CGFloat) -> CGImage? {
    let heavy = volume >= 2.6
    if isLeft {
      return heavy ? sideLeftHeavySprite : sideLeftSmallSprite
    } else {
      return heavy ? sideRightHeavySprite : sideRightSmallSprite
    }
  }

  private static func sideBeadSize(for volume: CGFloat) -> CGSize {
    let v = max(0.25, min(16.0, volume))
    if v < 1.15 {
      // Delicate side bead hugging the vertical border
      let t = (v - 0.25) / 0.90
      let w = 4.2 + 2.4 * t
      return CGSize(width: w, height: w * 1.38)
    } else if v < 3.10 {
      // Medium side clinging blister
      let t = (v - 1.15) / 1.95
      let w = 6.8 + 2.8 * t
      return CGSize(width: w, height: w * 1.52)
    } else {
      // Heavy coalesced side runner
      let t = min(1.0, (v - 3.10) / 8.5)
      let w = 9.8 + 4.4 * t
      return CGSize(width: w, height: w * 1.72)
    }
  }

  private static func fallingDropSprite(for volume: CGFloat) -> CGImage? {
    if volume < 1.15 { return dropSmallSprite }
    if volume < 3.10 { return dropMediumSprite }
    return dropHeavySprite
  }

  private static func fallingDropSize(for volume: CGFloat) -> CGSize {
    let v = max(0.25, min(16.0, volume))
    if v < 1.15 {
      // Delicate small droplet: 4.0..6.6 pt wide
      let t = (v - 0.25) / 0.90
      let w = 4.0 + 2.6 * t
      return CGSize(width: w, height: w * 1.10)
    } else if v < 3.10 {
      // Medium plump falling drop: 7.4..10.8 pt wide
      let t = (v - 1.15) / 1.95
      let w = 7.4 + 3.4 * t
      return CGSize(width: w, height: w * 1.24)
    } else {
      // Heavy falling gocciolona: 11.6..17.5 pt wide, 15.8..24.0 pt tall
      let t = min(1.0, (v - 3.10) / 8.5)
      let w = 11.6 + 5.9 * t
      return CGSize(width: w, height: w * 1.36)
    }
  }

  private static func fallingSnowSprite(for volume: CGFloat) -> CGImage? {
    if volume < 1.15 { return fallingSnowSmallSprite }
    if volume < 3.10 { return fallingSnowMediumSprite }
    return fallingSnowHeavySprite
  }

  private static func fallingSnowSize(for volume: CGFloat) -> CGSize {
    let v = max(0.25, min(14.0, volume))
    if v < 1.15 {
      // Crisp small powdery flake: 3.6..6.0 pt
      let t = (v - 0.25) / 0.90
      let s = 3.6 + 2.4 * t
      return CGSize(width: s, height: s)
    } else if v < 3.10 {
      // Medium fluffy crystalline snowflake: 6.8..10.4 pt
      let t = (v - 1.15) / 1.95
      let s = 6.8 + 3.6 * t
      return CGSize(width: s, height: s)
    } else {
      // Big heavy wet-snow clump ("chicco grande"): 11.2..16.5 pt
      let t = min(1.0, (v - 3.10) / 5.5)
      let s = 11.2 + 5.3 * t
      return CGSize(width: s, height: s * 0.94)
    }
  }

  // MARK: - Init & Lifecycle

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)

    isOpaque = false
    clipsToBounds = true
    isUserInteractionEnabled = false
    backgroundColor = .clear

    // Unique per-card non-uniform border hotspots (1, 2, or 3 localized zones per card)
    cardSpawnRateScale = CGFloat.random(in: 0.78...1.28)
    let hotspotCount = Int.random(in: 1...3)
    if hotspotCount == 1 {
      let onLeft = Bool.random()
      cardHotspots = [onLeft ? CGFloat.random(in: 0.06...0.26) : CGFloat.random(in: 0.74...0.94)]
    } else if hotspotCount == 2 {
      cardHotspots = [CGFloat.random(in: 0.06...0.34), CGFloat.random(in: 0.66...0.94)]
    } else {
      cardHotspots = [
        CGFloat.random(in: 0.06...0.22),
        CGFloat.random(in: 0.38...0.62),
        CGFloat.random(in: 0.78...0.94),
      ]
    }
    cardTilt = CGFloat.random(in: -0.35...0.35)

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

    // Realistic Moon placed cleanly in the open upper-right night sky
    let moonDia = min(74.0, max(54.0, min(b.width, b.height) * 0.165))
    let moonCenter = CGPoint(x: b.width * 0.80, y: max(96.0, b.height * 0.125))
    moonLayer.frame = CGRect(
      x: moonCenter.x - moonDia * 0.5,
      y: moonCenter.y - moonDia * 0.5,
      width: moonDia,
      height: moonDia
    )
    let moonGlowSize = moonDia * 3.4
    moonGlowLayer.frame = CGRect(
      x: moonCenter.x - moonGlowSize * 0.5,
      y: moonCenter.y - moonGlowSize * 0.5,
      width: moonGlowSize,
      height: moonGlowSize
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
    cardFXLayer.frame = b

    if isCardEdge {
      let range = cardTopRange()
      for ent in topEntities {
        ent.x = max(range.leftX, min(range.rightX, ent.x))
        ent.applyLayout(animated: false)
      }
      for sb in sideBeads {
        let sx: CGFloat = sb.isLeft ? 0.6 : (b.width - 0.6)
        sb.y = max(r, min(max(r, b.height - r), sb.y))
        sb.layer.position = CGPoint(x: sx, y: sb.y)
      }
      for bd in bottomDrops {
        bd.x = max(range.leftX, min(range.rightX, bd.x))
        bd.applyLayout(cardHeight: b.height, animated: false)
      }
      for se in snowEntities {
        se.x = max(range.leftX, min(range.rightX, se.x))
        se.applyLayout(animated: false)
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

  func setMoonPhase(_ value: Double) {
    guard value.isFinite else { return }
    let norm = CGFloat(((value.truncatingRemainder(dividingBy: 1.0)) + 1.0).truncatingRemainder(dividingBy: 1.0))
    guard abs(norm - targetMoonPhase) > 0.005 else { return }
    targetMoonPhase = norm
    if !isCardEdge {
      applyWeatherState(animated: false)
    }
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

  private func sampleNonUniformTopX(hotspotBias: CGFloat = 0.62) -> CGFloat {
    let range = cardTopRange()
    let span = range.rightX - range.leftX
    let u: CGFloat
    if !cardHotspots.isEmpty && CGFloat.random(in: 0..<1) < hotspotBias {
      let center = cardHotspots[Int.random(in: 0..<cardHotspots.count)]
      let spread = (CGFloat.random(in: -1...1) + CGFloat.random(in: -1...1)) * 0.095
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
    cornerCooldownLeft = 0
    cornerCooldownRight = 0
    bottomDetachCooldown = 0
    snowShedCooldown = 0

    for ent in topEntities {
      ent.layer.removeAllAnimations()
      ent.layer.removeFromSuperlayer()
    }
    topEntities.removeAll()

    for sb in sideBeads {
      sb.layer.removeAllAnimations()
      sb.layer.removeFromSuperlayer()
    }
    sideBeads.removeAll()

    for bd in bottomDrops {
      bd.layer.removeAllAnimations()
      bd.layer.removeFromSuperlayer()
    }
    bottomDrops.removeAll()

    for se in snowEntities {
      se.layer.removeAllAnimations()
      se.layer.removeFromSuperlayer()
    }
    snowEntities.removeAll()

    if let sublayers = cardFXLayer.sublayers {
      for sub in sublayers {
        sub.removeAllAnimations()
        sub.removeFromSuperlayer()
      }
    }
  }

  // MARK: - Synchronized 60fps Frame Step (Border-Only Physics)

  @discardableResult
  fileprivate func refreshCachedWindowFrame(at now: CFTimeInterval) -> Bool {
    guard isCardEdge, !isHidden, alpha > 0.05, bounds.width > 48, bounds.height > 24, let win = window else {
      cachedWindowFrame = .null
      cachedWindowFrameStamp = -1
      cachedIsNearViewport = false
      return false
    }
    let wf = convert(bounds, to: win)
    cachedWindowFrame = wf
    cachedWindowFrameStamp = now
    cachedIsNearViewport = wf.intersects(win.bounds.insetBy(dx: 0, dy: -160))
    return true
  }

  private func currentWindowFrame() -> CGRect {
    let driverStamp = WeatherDisplayLinkDriver.shared.frameTimestamp
    if cachedWindowFrameStamp == driverStamp && !cachedWindowFrame.isNull {
      return cachedWindowFrame
    }
    guard let win = window else { return .null }
    return convert(bounds, to: win)
  }

  private func activePeerCards() -> [WeatherSkyMetalView] {
    let snap = WeatherDisplayLinkDriver.shared.frameCardSnapshot
    if !snap.isEmpty {
      return snap
    }
    return Self.cardEdgeRegistry.allObjects
  }

  fileprivate func stepFrame(dt: CGFloat, now: CFTimeInterval) {
    // Zero CPU spent on off-screen cards scrolled outside the viewport!
    guard cachedIsNearViewport, bounds.width > 48, bounds.height > 32 else { return }

    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))
    let effPow = CGFloat(pow(Double(eff), 1.25))
    let windLat = currentWindLateral(at: now)

    if targetKind == "snow" {
      // Snow — strictly TOP-BORDER ONLY (never slides down side borders, never hangs on bottom).
      // Identical intensity-driven physics as rain: spawn rate, flake size (tiny to big clumps),
      // fall speed, and gradual non-uniform single-entity coagulation!
      let rate = (0.20 + effPow * 5.80) * (bounds.width / 340.0) * cardSpawnRateScale
      let prob = min(0.68, rate * dt)
      let maxInFlight = eff > 0.65 ? 12 : 8
      if activeIncoming < maxInFlight && CGFloat.random(in: 0..<1) < prob {
        spawnIncomingSnowflake(eff: eff, windLat: windLat)
      }

      if snowShedCooldown > 0 { snowShedCooldown = max(0, snowShedCooldown - CFTimeInterval(dt)) }
      if !snowEntities.isEmpty {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        stepTopSnowEquilibrium(dt: dt, eff: eff, windLat: windLat)
        CATransaction.commit()
      }
      return
    }

    // Rain / Storm — strictly border-only (zero drops inside card body!)
    // Rain intensity strongly governs formation rate, drop size spectrum, and fall speed.
    let rate = (0.20 + effPow * 6.40) * (bounds.width / 340.0) * cardSpawnRateScale
    let prob = min(0.72, rate * dt)
    let maxInFlight = eff > 0.65 ? 11 : 7
    if activeIncoming < maxInFlight && CGFloat.random(in: 0..<1) < prob {
      spawnIncomingTopDrop(eff: eff, windLat: windLat)
    }

    if cornerCooldownLeft > 0 { cornerCooldownLeft = max(0, cornerCooldownLeft - CFTimeInterval(dt)) }
    if cornerCooldownRight > 0 { cornerCooldownRight = max(0, cornerCooldownRight - CFTimeInterval(dt)) }
    if bottomDetachCooldown > 0 { bottomDetachCooldown = max(0, bottomDetachCooldown - CFTimeInterval(dt)) }

    guard !topEntities.isEmpty || !sideBeads.isEmpty || !bottomDrops.isEmpty else { return }

    CATransaction.begin()
    CATransaction.setDisableActions(true)
    stepTopCornerEquilibrium(dt: dt, eff: eff, windLat: windLat)
    stepSideBeads(dt: dt, eff: eff, windLat: windLat)
    stepBottomMarginEquilibrium(dt: dt, eff: eff, windLat: windLat)
    CATransaction.commit()
  }

  // MARK: - Incoming Top-Border Drops (Bimodal Mix: Lots of Tiny + Intensity-Scaled Giants!)

  /// Bimodal raindrop distribution scaled directly by rain intensity (`eff` 0.06..1.0):
  /// - Standalone giant drops are kept rare (`0%` drizzle -> `~7%` heavy storm) so giant
  ///   beads & coaguli form predominantly through natural coalescence, while crisp tiny
  ///   droplets (`~68-88%`) and medium drops (`~12-25%`) keep borders lively.
  private func sampleIncomingDropVolume(eff: CGFloat) -> CGFloat {
    let roll = CGFloat.random(in: 0..<1)
    let standaloneGiantChance = max(0.0, (eff - 0.30) * 0.10) // 0% drizzle -> ~2% moderate -> ~7% heavy storm
    let mediumChance = 0.12 + eff * 0.13                       // ~13% drizzle -> ~25% heavy rain

    if roll < standaloneGiantChance {
      // Occasional standalone heavy "gocciolona" in strong rain
      return CGFloat.random(in: 3.30...(4.60 + eff * 2.40))
    } else if roll < standaloneGiantChance + mediumChance {
      // Medium plump raindrop
      return CGFloat.random(in: 1.25...(2.40 + eff * 0.45))
    } else {
      // Delicate small/tiny raindrop (stays crisp and small even in heavy rain!)
      return CGFloat.random(in: 0.26...0.96)
    }
  }

  private func spawnIncomingTopDrop(eff: CGFloat, windLat: CGFloat) {
    let dropVol = sampleIncomingDropVolume(eff: eff)
    let r = cardCornerRadius()
    // Direct corner hits mostly involve small/medium droplets (standalone giant side drops are rare!)
    let cornerChance: CGFloat = dropVol >= 3.1 ? 0.04 : 0.14
    let hitsSideCorner = activeRollovers < Self.maxActiveRollovers && CGFloat.random(in: 0..<1) < cornerChance
    let cornerIsLeft = Bool.random()
    let landX: CGFloat
    if hitsSideCorner {
      landX = cornerIsLeft ? max(4.0, r * 0.72) : min(bounds.width - 4.0, bounds.width - r * 0.72)
    } else {
      // Tiny drops scatter freely all along the rim; medium/giant drops lean slightly toward hotspots
      landX = sampleNonUniformTopX(hotspotBias: dropVol < 1.15 ? 0.44 : 0.68)
    }

    // Never draw a sky drop flying through the middle of a card directly above!
    var startH = CGFloat.random(in: 42...88)
    if let gapAbove = findGapAbove(localX: landX) {
      if gapAbove < 26.0 {
        // Card sits tightly under another card: receives most water from upper cascades & liquid bridges!
        if CGFloat.random(in: 0..<1) < 0.80 { return }
        startH = max(5.0, gapAbove - 2.0)
      } else {
        startH = min(startH, gapAbove - 2.0)
      }
    }

    let slantPerPt = windLat * 0.34
    let startPt = CGPoint(x: landX - slantPerPt * startH, y: -startH)

    let sz = Self.fallingDropSize(for: dropVol)
    let endPt = CGPoint(x: landX, y: 0.8 - sz.height * 0.38)

    // Bigger drops & heavier rain fall noticeably faster!
    let sizeSpeedBoost = min(0.16, Double(dropVol) * 0.020)
    let intensityBoost = Double(eff) * 0.14
    let fallScale = Double(min(1.0, max(0.35, startH / 56.0)))
    let fallDur = max(0.10, (Double.random(in: 0.36...0.52) - intensityBoost - sizeSpeedBoost) * fallScale)

    let drop = CALayer()
    drop.contents = Self.fallingDropSprite(for: dropVol)
    drop.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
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
      if hitsSideCorner && self.activeRollovers < Self.maxActiveRollovers {
        self.launchTopCornerRollover(isLeft: cornerIsLeft, volume: dropVol)
      } else {
        self.landTopDrop(at: landX, volume: dropVol, fromCascade: false)
      }
    }

    let pos = CABasicAnimation(keyPath: "position")
    pos.fromValue = NSValue(cgPoint: startPt)
    pos.toValue = NSValue(cgPoint: endPt)
    pos.duration = fallDur
    pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false

    let alpha = CAKeyframeAnimation(keyPath: "opacity")
    alpha.values = [0.0, 0.84, 0.96]
    alpha.keyTimes = [0.0, 0.30, 1.0]
    alpha.duration = fallDur
    alpha.fillMode = .forwards
    alpha.isRemovedOnCompletion = false

    drop.add(pos, forKey: "inFall")
    drop.add(alpha, forKey: "inFade")
    CATransaction.commit()
  }

  private func spawnMicroSplash(at pt: CGPoint, intensity: CGFloat, isSnow: Bool = false) {
    let count = intensity > 1.35 ? 4 : (intensity > 0.95 ? 3 : 2)
    for _ in 0..<count {
      let dot = CALayer()
      let sz = isSnow ? CGFloat.random(in: 2.0...3.4) : CGFloat.random(in: 2.4...4.2) * min(1.3, 0.78 + intensity * 0.3)
      dot.contents = isSnow ? Self.snowSprite : Self.dropSmallSprite
      dot.bounds = CGRect(x: 0, y: 0, width: sz, height: sz)
      dot.position = pt
      dot.opacity = 0.0
      cardFXLayer.addSublayer(dot)

      let dx = CGFloat.random(in: -9.5...9.5) * intensity
      let peakY = pt.y - CGFloat.random(in: 5.0...12.0) * intensity
      let dur = Double.random(in: 0.16...0.27)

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
      op.values = [0.80, 0.58, 0.0]
      op.keyTimes = [0.0, 0.45, 1.0]
      op.duration = dur
      op.fillMode = .both
      op.isRemovedOnCompletion = false

      dot.add(pos, forKey: "spArc")
      dot.add(op, forKey: "spFade")
      CATransaction.commit()
    }
  }

  private func animateQuickMergeBead(from startPt: CGPoint, to endPt: CGPoint, volume: CGFloat) {
    let sz = Self.fallingDropSize(for: volume)
    let join = CALayer()
    join.contents = Self.fallingDropSprite(for: volume)
    join.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height * 0.85)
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
    sx.values = [0.95, 1.32, 0.44]
    sx.keyTimes = [0.0, 0.52, 1.0]
    sx.duration = dur

    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = [0.94, 0.84, 0.0]
    fade.keyTimes = [0.0, 0.62, 1.0]
    fade.duration = dur
    fade.fillMode = .both
    fade.isRemovedOnCompletion = false

    join.add(slide, forKey: "mSlide")
    join.add(sx, forKey: "mStretch")
    join.add(fade, forKey: "mFade")
    CATransaction.commit()
  }

  // MARK: - Top Border Unified Coalescence & Animated Surface-Tension Wobble

  private func landTopDrop(at rawX: CGFloat, volume addVol: CGFloat, fromCascade: Bool) {
    guard isCardEdge, bounds.width > 48 else { return }
    let range = cardTopRange()
    let x = max(range.leftX, min(range.rightX, rawX))

    if fromCascade || addVol >= 2.6 {
      let splashStrength = min(1.75, (fromCascade ? 0.95 : 0.65) + addVol * 0.13)
      spawnMicroSplash(at: CGPoint(x: x, y: 0.2), intensity: splashStrength, isSnow: false)
    }

    var best: TopBorderEntity?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    // Small drops only merge when they genuinely touch an existing drop, so tiny droplets stay visible beside giants!
    let extraReach: CGFloat = fromCascade ? 9.0 : (addVol < 1.15 ? 2.4 : 6.5)
    for ent in topEntities {
      let dist = abs(ent.x - x)
      let capture = ent.visualHalfWidth + extraReach
      if dist <= capture && dist < bestDist {
        bestDist = dist
        best = ent
      }
    }

    if best == nil && topEntities.count >= Self.maxTopEntities {
      for ent in topEntities {
        let dist = abs(ent.x - x)
        if dist < 32.0 && dist < bestDist {
          bestDist = dist
          best = ent
        }
      }
    }

    if let target = best {
      let totalVol = min(26.0, target.volume + addVol)
      let newX = (target.x * target.volume + x * addVol) / max(0.01, target.volume + addVol)
      target.x = max(range.leftX, min(range.rightX, newX))
      target.volume = totalVol

      if abs(target.x - x) > 1.5 {
        animateQuickMergeBead(
          from: CGPoint(x: x, y: -target.layerSize.height * 0.30),
          to: CGPoint(x: target.x, y: -target.layerSize.height * 0.34),
          volume: addVol
        )
      }

      target.applyLayout(animated: true)
      target.playMergeJiggle(strong: addVol >= 2.5 || fromCascade)

      let merged = coalesceTouchingTopEntities(around: target)
      evaluateTopCornerEquilibrium(merged)
    } else if topEntities.count < Self.maxTopEntities {
      let ent = TopBorderEntity(
        x: x,
        volume: addVol,
        cornerPinThreshold: CGFloat.random(in: 5.0...9.2)
      )
      cardFXLayer.addSublayer(ent.layer)
      ent.applyLayout(animated: false)
      ent.playLandingPop()
      topEntities.append(ent)

      let merged = coalesceTouchingTopEntities(around: ent)
      evaluateTopCornerEquilibrium(merged)
    }
  }

  @discardableResult
  private func coalesceTouchingTopEntities(around seed: TopBorderEntity) -> TopBorderEntity {
    let range = cardTopRange()
    var current = seed

    while true {
      var matchIdx: Int?
      for (idx, other) in topEntities.enumerated() {
        if other === current { continue }
        let touch = (current.visualHalfWidth + other.visualHalfWidth) * 0.88 + 2.5
        if abs(other.x - current.x) < touch {
          matchIdx = idx
          break
        }
      }
      guard let idx = matchIdx else { break }

      let other = topEntities[idx]
      let survivor = other.volume > current.volume ? other : current
      let absorbed = survivor === other ? current : other

      if let rIdx = topEntities.firstIndex(where: { $0 === absorbed }) {
        topEntities.remove(at: rIdx)
      }

      let combined = min(26.0, survivor.volume + absorbed.volume)
      let weightedX = (survivor.x * survivor.volume + absorbed.x * absorbed.volume) / max(0.01, survivor.volume + absorbed.volume)
      survivor.x = max(range.leftX, min(range.rightX, weightedX))
      survivor.volume = combined

      // Animate the absorbed entity smoothly sliding and dissolving into the unified survivor!
      let absLayer = absorbed.layer
      let startPt = absLayer.position
      let endPt = CGPoint(x: survivor.x, y: 0.7)
      absLayer.opacity = 0.0
      let dur: CFTimeInterval = 0.22

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak absLayer] in
        absLayer?.removeFromSuperlayer()
      }
      let slide = CABasicAnimation(keyPath: "position")
      slide.fromValue = NSValue(cgPoint: startPt)
      slide.toValue = NSValue(cgPoint: endPt)
      slide.duration = dur
      slide.timingFunction = CAMediaTimingFunction(name: .easeIn)
      slide.fillMode = .both
      slide.isRemovedOnCompletion = false

      let squish = CABasicAnimation(keyPath: "transform.scale.x")
      squish.fromValue = 1.0
      squish.toValue = 0.55
      squish.duration = dur

      let fade = CAKeyframeAnimation(keyPath: "opacity")
      fade.values = [0.95, 0.82, 0.0]
      fade.keyTimes = [0.0, 0.58, 1.0]
      fade.duration = dur
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false

      absLayer.add(slide, forKey: "entSlide")
      absLayer.add(squish, forKey: "entSquish")
      absLayer.add(fade, forKey: "entFade")
      CATransaction.commit()

      survivor.applyLayout(animated: true)
      survivor.playMergeJiggle(strong: absorbed.volume >= 2.0)
      current = survivor
    }

    return current
  }

  private func evaluateTopCornerEquilibrium(_ ent: TopBorderEntity) {
    guard bounds.width > 48, bounds.height > 44, activeRollovers < Self.maxActiveRollovers else { return }
    let range = cardTopRange()

    let nearLeft = ent.leftEdge <= range.leftX + 18.0
    let nearRight = ent.rightEdge >= range.rightX - 18.0
    let canSlipSmallOrMed = ent.cornerAge >= ent.cornerReleaseDelay

    if cornerCooldownLeft <= 0 && nearLeft && (ent.volume >= ent.cornerPinThreshold || (ent.leftEdge <= range.leftX + 12.0 && canSlipSmallOrMed)) {
      releaseTopCornerSlug(from: ent, isLeft: true)
    } else if cornerCooldownRight <= 0 && nearRight && (ent.volume >= ent.cornerPinThreshold || (ent.rightEdge >= range.rightX - 12.0 && canSlipSmallOrMed)) {
      releaseTopCornerSlug(from: ent, isLeft: false)
    }
  }

  private func releaseTopCornerSlug(from ent: TopBorderEntity, isLeft: Bool) {
    let range = cardTopRange()
    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))
    let minCd = max(0.35, 1.35 - Double(eff) * 0.90)
    let maxCd = max(0.75, 2.35 - Double(eff) * 1.40)

    let releaseVol: CGFloat
    let remaining: CGFloat
    if ent.volume < 3.4 {
      // Small or medium droplet rolls cleanly over the corner as a whole drop!
      releaseVol = ent.volume
      remaining = 0
    } else {
      // Larger coagulo breaks off a slug ranging from small/medium to giant
      releaseVol = min(14.0, max(0.65, ent.volume * CGFloat.random(in: 0.22...0.64)))
      remaining = ent.volume - releaseVol
    }

    if remaining < 0.55 {
      if let idx = topEntities.firstIndex(where: { $0 === ent }) {
        topEntities.remove(at: idx)
      }
      ent.layer.removeAllAnimations()
      ent.layer.removeFromSuperlayer()
    } else {
      // Scorporazione: remaining unified coagulo recoils slightly inward with elastic wobble
      ent.volume = remaining
      ent.cornerAge = 0
      ent.x = isLeft ? min(range.rightX, ent.x + 4.0) : max(range.leftX, ent.x - 4.0)
      ent.applyLayout(animated: true)
      ent.playMergeJiggle(strong: false)
    }

    if isLeft {
      cornerCooldownLeft = Double.random(in: minCd...maxCd)
    } else {
      cornerCooldownRight = Double.random(in: minCd...maxCd)
    }
    launchTopCornerRollover(isLeft: isLeft, volume: releaseVol)
  }

  private func stepTopCornerEquilibrium(dt: CGFloat, eff: CGFloat, windLat: CGFloat) {
    guard !topEntities.isEmpty else { return }
    let range = cardTopRange()
    let midX = (range.leftX + range.rightX) * 0.5
    let ageScale = 0.70 + Double(eff) * 0.90
    let snapshot = topEntities
    for ent in snapshot {
      guard topEntities.contains(where: { $0 === ent }) else { continue }

      if ent.leftEdge <= range.leftX + 12.0 || ent.rightEdge >= range.rightX - 12.0 {
        ent.cornerAge += CFTimeInterval(dt) * ageScale
      }

      // Heavy unified coaguli slowly creep along the rim toward an edge under wind + micro-tilt
      if ent.volume >= 7.5 {
        let dirBias = windLat * 0.70 + cardTilt * 0.55 + (ent.x < midX ? -0.35 : 0.35)
        let creepDir: CGFloat = dirBias >= 0 ? 1.0 : -1.0
        let creepSpeed = min(9.5, (1.8 + (ent.volume - 7.5) * 0.52) * (0.65 + eff * 0.65))
        ent.x = max(range.leftX, min(range.rightX, ent.x + creepDir * creepSpeed * dt))
        ent.layer.position = CGPoint(x: ent.x, y: 0.7)
        let merged = coalesceTouchingTopEntities(around: ent)
        evaluateTopCornerEquilibrium(merged)
      } else {
        evaluateTopCornerEquilibrium(ent)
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

    let dur = Double.random(in: 1.8...2.8)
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
    let path = UIBezierPath()
    let endPt: CGPoint
    if isLeft {
      path.move(to: CGPoint(x: r + 2.0, y: 0.5))
      path.addLine(to: CGPoint(x: r, y: 0.5))
      path.addArc(
        withCenter: CGPoint(x: r, y: r),
        radius: r - 0.5,
        startAngle: -.pi * 0.5,
        endAngle: .pi,
        clockwise: false
      )
      endPt = CGPoint(x: 0.5, y: r)
    } else {
      path.move(to: CGPoint(x: w - r - 2.0, y: 0.5))
      path.addLine(to: CGPoint(x: w - r, y: 0.5))
      path.addArc(
        withCenter: CGPoint(x: w - r, y: r),
        radius: r - 0.5,
        startAngle: -.pi * 0.5,
        endAngle: 0,
        clockwise: true
      )
      endPt = CGPoint(x: w - 0.5, y: r)
    }

    // Rim-hugging sessile bead rotating tangentially around the 22pt glass corner
    let sideSz = Self.sideBeadSize(for: volume)
    let rollLayer = CALayer()
    rollLayer.contents = volume < 1.8 ? Self.sessileMicroSprite : Self.sessileMediumASprite
    rollLayer.anchorPoint = CGPoint(x: 0.5, y: 0.89)
    rollLayer.bounds = CGRect(x: 0, y: 0, width: sideSz.height * 0.92, height: sideSz.width * 1.05)
    rollLayer.position = endPt
    rollLayer.opacity = 0.96
    cardFXLayer.addSublayer(rollLayer)

    let rollDur: CFTimeInterval = max(0.22, min(0.46, 0.44 - Double(min(volume, 12.0)) * 0.016))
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
    pos.rotationMode = isLeft ? .rotateAutoReverse : .rotateAuto
    pos.timingFunction = CAMediaTimingFunction(name: .easeIn)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false
    rollLayer.add(pos, forKey: "topCornerRoll")
    CATransaction.commit()
  }

  private func spawnSideBead(isLeft: Bool, startY: CGFloat, volume: CGFloat) {
    guard isCardEdge, bounds.width > 48, bounds.height > 44 else { return }
    let r = cardCornerRadius()
    let bottomY = max(r + 6.0, bounds.height - r)
    let sideX: CGFloat = isLeft ? 0.6 : (bounds.width - 0.6)

    // Never stops mid-edge: either hugs surface tension all the way to the bottom lip,
    // OR loses grip along the lower side/corner and falls straight down onto cards below!
    let detachChance: CGFloat = volume >= 3.2 ? 0.40 : (volume >= 1.2 ? 0.26 : 0.16)
    let fallsOffSide = CGFloat.random(in: 0..<1) < detachChance
    let detachY: CGFloat
    if fallsOffSide {
      let span = max(4.0, bottomY - startY)
      detachY = startY + span * CGFloat.random(in: 0.64...1.0)
    } else {
      detachY = bottomY
    }

    let beadLayer = CALayer()
    beadLayer.contents = Self.sideBeadSprite(isLeft: isLeft, volume: volume)
    beadLayer.opacity = 0.96
    cardFXLayer.addSublayer(beadLayer)

    let sb = SideBead(
      isLeft: isLeft,
      y: startY,
      volume: volume,
      layer: beadLayer,
      vy: 22.0 + min(52.0, volume * 6.0),
      fallsOffSide: fallsOffSide,
      detachY: detachY
    )
    let sz = sb.layerSize
    beadLayer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
    beadLayer.position = CGPoint(x: sideX, y: sb.y)

    sideBeads.append(sb)
  }

  private func stepSideBeads(dt: CGFloat, eff: CGFloat, windLat: CGFloat) {
    guard !sideBeads.isEmpty else { return }
    let w = bounds.width
    let h = bounds.height
    let r = cardCornerRadius()
    let bottomY = max(r + 6.0, h - r)

    let snapshot = sideBeads
    for sb in snapshot {
      guard sideBeads.contains(where: { $0 === sb }) else { continue }
      let sideX: CGFloat = sb.isLeft ? 0.6 : (w - 0.6)
      let trailX: CGFloat = sb.isLeft ? -1.4 : (w + 1.4)

      // Tiny drops glide gently; medium/giant drops accelerate smoothly — none ever stall mid-edge!
      let maxVy = min(190.0, (32.0 + sb.volume * 12.5) * (0.78 + eff * 0.38))
      let accel = 30.0 + sb.volume * 8.0
      sb.vy = min(maxVy, sb.vy + accel * dt)
      sb.y += sb.vy * dt

      // Residual evaporating moisture trail behind rapid medium/heavy side slides
      if sb.y - sb.lastTrailY >= 14.0 && sb.vy > 52.0 && sb.volume >= 2.4 {
        spawnEvaporatingMoistureSegment(
          from: CGPoint(x: trailX, y: sb.lastTrailY),
          to: CGPoint(x: trailX, y: sb.y),
          width: 1.0
        )
        sb.lastTrailY = sb.y
      }

      // Cumulative merging when a faster/heavier drop overtakes a smaller one on the same side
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
          sb.volume = min(16.0, sb.volume + v.volume * 0.92)
          animateQuickMergeBead(
            from: CGPoint(x: trailX, y: v.y),
            to: CGPoint(x: trailX, y: sb.y),
            volume: v.volume
          )
          v.layer.removeAllAnimations()
          v.layer.removeFromSuperlayer()
        }
        sb.updateSprite()
        let nsz = sb.layerSize
        sb.layer.bounds = CGRect(x: 0, y: 0, width: nsz.width, height: nsz.height)

        let wobble = CAKeyframeAnimation(keyPath: "transform.scale.y")
        wobble.values = [1.0, 1.24, 0.90, 1.06, 1.0]
        wobble.keyTimes = [0.0, 0.28, 0.56, 0.82, 1.0]
        wobble.duration = 0.28
        sb.layer.add(wobble, forKey: "sideWobble")
      }

      if sb.fallsOffSide && sb.y >= sb.detachY {
        // Gravity wins: detaches cleanly from the side border and falls down onto cards below!
        let vol = sb.volume
        let dropPt = CGPoint(x: trailX, y: sb.y)
        if let idx = sideBeads.firstIndex(where: { $0 === sb }) {
          sideBeads.remove(at: idx)
        }
        sb.layer.removeAllAnimations()
        sb.layer.removeFromSuperlayer()
        detachAndFall(
          from: dropPt,
          cardBottomRefY: dropPt.y,
          volume: vol,
          windLat: windLat,
          isSnow: false
        )
      } else if sb.y >= bottomY {
        // Surface tension wins: glides around the bottom 22pt rounded corner onto the bottom lip!
        let vol = sb.volume
        let leftSide = sb.isLeft
        if let idx = sideBeads.firstIndex(where: { $0 === sb }) {
          sideBeads.remove(at: idx)
        }
        sb.layer.removeAllAnimations()
        sb.layer.removeFromSuperlayer()
        launchBottomCornerFeed(isLeft: leftSide, volume: vol)
      } else {
        let stretchY = min(1.22, 1.02 + sb.vy / 340.0)
        let squeezeX = 1.0 / sqrt(stretchY)
        sb.layer.position = CGPoint(x: sideX, y: sb.y)
        sb.layer.transform = CATransform3DMakeScale(squeezeX, stretchY, 1.0)
      }
    }
  }

  /// Guides a side-perimeter drop around the bottom 22pt rounded corner by surface tension
  /// using a true hanging-meniscus conformation (`pendantBeadSprite` hugging the underside,
  /// never a pointy raindrop!), targeting an existing bottom drop if one is along its path.
  private func launchBottomCornerFeed(isLeft: Bool, volume: CGFloat) {
    let w = bounds.width
    let h = bounds.height
    guard w > 48, h > 44 else { return }

    let r = cardCornerRadius()
    let maxCrawl = max(12.0, min(130.0, w * 0.44 - r))
    var crawlInward = CGFloat.random(in: 8.0...maxCrawl)

    // If an existing hanging drop already sits along our crawl path, glide straight into it!
    if isLeft {
      if let hit = bottomDrops
        .filter({ $0.x >= r && $0.x <= r + crawlInward + 14.0 })
        .min(by: { $0.x < $1.x }) {
        crawlInward = max(4.0, hit.x - r)
      }
    } else {
      if let hit = bottomDrops
        .filter({ $0.x <= w - r && $0.x >= w - r - crawlInward - 14.0 })
        .max(by: { $0.x < $1.x }) {
        crawlInward = max(4.0, (w - r) - hit.x)
      }
    }

    let path = UIBezierPath()
    let endPt: CGPoint
    if isLeft {
      path.move(to: CGPoint(x: 0.6, y: h - r))
      path.addArc(
        withCenter: CGPoint(x: r, y: h - r),
        radius: r - 0.6,
        startAngle: .pi,
        endAngle: .pi * 0.5,
        clockwise: false
      )
      endPt = CGPoint(x: r + crawlInward, y: h - 0.6)
      path.addLine(to: endPt)
    } else {
      path.move(to: CGPoint(x: w - 0.6, y: h - r))
      path.addArc(
        withCenter: CGPoint(x: w - r, y: h - r),
        radius: r - 0.6,
        startAngle: 0,
        endAngle: .pi * 0.5,
        clockwise: true
      )
      endPt = CGPoint(x: w - r - crawlInward, y: h - 0.6)
      path.addLine(to: endPt)
    }

    let v = max(0.30, min(16.0, volume))
    let c = CGFloat(pow(Double(v), 0.42))
    let baseW = min(18.0, 4.6 * c + 2.2)
    let feedLayer = CALayer()
    feedLayer.contents = volume >= 2.8 ? Self.pendantWideSprite : Self.pendantBeadSprite
    feedLayer.anchorPoint = CGPoint(x: 0.5, y: 0.08)
    feedLayer.bounds = CGRect(x: 0, y: 0, width: baseW * 1.24, height: baseW * 0.86)
    feedLayer.position = endPt
    feedLayer.opacity = 0.96
    cardFXLayer.addSublayer(feedLayer)

    let dur = max(0.30, min(0.88, Double(r * 1.5 + crawlInward) / 98.0))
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
    pos.rotationMode = isLeft ? .rotateAuto : .rotateAutoReverse
    pos.timingFunction = CAMediaTimingFunction(name: .easeOut)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false
    feedLayer.add(pos, forKey: "botCornerFeed")
    CATransaction.commit()
  }

  // MARK: - Bottom Margin Hanging Drops, Instant Liquid-Bridge Fusion & Cascade

  /// Checks if a hanging drop on this card's bottom lip physically touches a water drop/coagulo
  /// (or the top rim) on a card directly below across a tight gap. If contact occurs, surface
  /// tension IMMEDIATELY bridges and fuses the hanging drop straight into the card below —
  /// never waiting for a delayed fall or overlapping!
  @discardableResult
  private func tryBridgeToCardBelow(_ bd: BottomPendantDrop, eff: CGFloat) -> Bool {
    let selfRect = currentWindowFrame()
    guard !selfRect.isNull else { return false }
    guard let below = findCardBelow(
      refLocalPoint: CGPoint(x: bd.x, y: bounds.height),
      windDriftPerPt: 0
    ) else { return false }

    let tipWinY = selfRect.minY + bounds.height + bd.tipOffsetY
    let surfaceWinY = below.target.topSurfaceYInWindow(near: below.localX)

    guard tipWinY >= surfaceWinY - 1.5 else { return false }

    // Instant surface-tension liquid bridge!
    let transferVol: CGFloat
    let remnant: CGFloat
    if bd.volume >= 3.8 {
      transferVol = bd.volume * 0.82
      remnant = bd.volume - transferVol
    } else {
      transferVol = bd.volume
      remnant = 0
    }

    if remnant < 0.70 {
      if let idx = bottomDrops.firstIndex(where: { $0 === bd }) {
        bottomDrops.remove(at: idx)
      }
      bd.layer.removeAllAnimations()
      bd.layer.removeFromSuperlayer()
    } else {
      bd.volume = remnant
      bd.isNecking = false
      bd.neckProgress = 0.0
      bd.hangAge = 0.0
      bd.detachDelay = Double.random(in: 3.0...6.2) / (0.65 + Double(eff) * 0.85)
      bd.applyLayout(cardHeight: bounds.height, animated: true)
      bd.playSwellWobble(strong: false)
    }

    below.target.receiveDrop(localX: below.localX, volume: transferVol, isSnow: false)
    return true
  }

  private func addBottomMarginWater(at rawX: CGFloat, volume addVol: CGFloat) {
    guard isCardEdge, bounds.width > 48, bounds.height > 36 else { return }
    let range = cardTopRange()
    let x = max(range.leftX, min(range.rightX, rawX))
    let eff = min(1.0, targetIntensity + (targetKind == "storm" ? 0.25 : 0.0))

    // Merge into ANY nearby hanging drop (including one already necking!)
    var best: BottomPendantDrop?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    for bd in bottomDrops {
      let dist = abs(bd.x - x)
      if dist <= bd.visualHalfWidth + 15.0 && dist < bestDist {
        bestDist = dist
        best = bd
      }
    }

    if best == nil && bottomDrops.count >= Self.maxBottomDrops {
      for bd in bottomDrops {
        let dist = abs(bd.x - x)
        if dist < 56.0 && dist < bestDist {
          bestDist = dist
          best = bd
        }
      }
    }

    if let target = best {
      let total = min(18.0, target.volume + addVol)
      let weightedX = (target.x * target.volume + x * addVol) / max(0.01, target.volume + addVol)
      target.x = max(range.leftX, min(range.rightX, weightedX))
      target.volume = total
      target.detachDelay = max(0.30, target.detachDelay * 0.70)
      if target.isNecking {
        target.neckProgress = min(0.98, target.neckProgress + 0.28)
      }

      if abs(target.x - x) > 1.8 {
        animateQuickMergeBead(
          from: CGPoint(x: x, y: bounds.height + 2.0),
          to: CGPoint(x: target.x, y: bounds.height + 2.6),
          volume: addVol
        )
      }
      target.applyLayout(cardHeight: bounds.height, animated: true)
      target.playSwellWobble(strong: addVol >= 2.2)
      let merged = coalesceBottomDrops(around: target)
      tryBridgeToCardBelow(merged, eff: eff)
    } else if bottomDrops.count < Self.maxBottomDrops {
      let bd = BottomPendantDrop(
        x: x,
        volume: addVol,
        criticalMass: CGFloat.random(in: 4.5...7.8),
        eff: eff
      )
      cardFXLayer.addSublayer(bd.layer)
      bd.applyLayout(cardHeight: bounds.height, animated: false)
      bd.playSwellWobble(strong: false)
      bottomDrops.append(bd)
      let merged = coalesceBottomDrops(around: bd)
      tryBridgeToCardBelow(merged, eff: eff)
    }
  }

  @discardableResult
  private func coalesceBottomDrops(around seed: BottomPendantDrop) -> BottomPendantDrop {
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

      let total = min(18.0, survivor.volume + absorbed.volume)
      let weightedX = (survivor.x * survivor.volume + absorbed.x * absorbed.volume) / max(0.01, survivor.volume + absorbed.volume)
      survivor.x = max(range.leftX, min(range.rightX, weightedX))
      survivor.volume = total
      survivor.detachDelay = max(0.30, min(survivor.detachDelay, absorbed.detachDelay) * 0.70)
      if absorbed.isNecking {
        survivor.isNecking = true
        survivor.neckProgress = max(survivor.neckProgress, absorbed.neckProgress)
      }

      let absLayer = absorbed.layer
      let startPt = absLayer.position
      let endPt = CGPoint(x: survivor.x, y: bounds.height - 0.7)
      absLayer.opacity = 0.0
      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak absLayer] in
        absLayer?.removeFromSuperlayer()
      }
      let slide = CABasicAnimation(keyPath: "position")
      slide.fromValue = NSValue(cgPoint: startPt)
      slide.toValue = NSValue(cgPoint: endPt)
      slide.duration = 0.20
      slide.timingFunction = CAMediaTimingFunction(name: .easeIn)
      slide.fillMode = .both
      slide.isRemovedOnCompletion = false
      let fade = CABasicAnimation(keyPath: "opacity")
      fade.fromValue = 0.94
      fade.toValue = 0.0
      fade.duration = 0.20
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false
      absLayer.add(slide, forKey: "botMergePos")
      absLayer.add(fade, forKey: "botMergeFade")
      CATransaction.commit()

      survivor.applyLayout(cardHeight: bounds.height, animated: true)
      survivor.playSwellWobble(strong: true)
      current = survivor
    }

    return current
  }

  /// Advances every hanging bottom-margin drop:
  /// - First checks instant surface-tension bridging if a drop below grew up to touch it!
  /// - Ages each drop under gravity; once heavy (`volume >= criticalMass`) OR hung long enough
  ///   (`hangAge >= detachDelay`), it visibly elongates downward (`isNecking`).
  /// - The instant the stretching tip touches a drop on the card below, it bridges & fuses
  ///   immediately; otherwise at `neckProgress >= 1.0` it snaps off and falls!
  private func stepBottomMarginEquilibrium(dt: CGFloat, eff: CGFloat, windLat: CGFloat) {
    guard !bottomDrops.isEmpty else { return }

    let snapshot = bottomDrops
    for bd in snapshot {
      guard bottomDrops.contains(where: { $0 === bd }) else { continue }

      // Instant liquid-bridge coalescence if a drop/coagulo directly below touches this hanging drop!
      if tryBridgeToCardBelow(bd, eff: eff) {
        continue
      }

      if !bd.isNecking {
        bd.hangAge += CFTimeInterval(dt)
        let shouldStartNeck = (bd.volume >= bd.criticalMass && bottomDetachCooldown <= 0)
          || (bd.hangAge >= bd.detachDelay && bottomDetachCooldown <= 0)
        if shouldStartNeck {
          bd.isNecking = true
          bd.neckProgress = 0.0
          bottomDetachCooldown = max(0.26, 0.80 - Double(eff) * 0.42)
        }
        continue
      }

      // Smoothly elongate downward as gravity stretches the hanging liquid neck!
      let prevStage = bd.stage
      let speedBoost: CGFloat = 0.85 + eff * 0.45
      bd.neckProgress += (dt / bd.neckDuration) * speedBoost

      if bd.neckProgress < 1.0 {
        let newStage = bd.stage
        let sz = bd.layerSize
        if newStage != prevStage {
          bd.currentStage = newStage
          bd.layer.contents = bd.spriteImage()
        }
        bd.layer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
        bd.layer.position = CGPoint(x: bd.x, y: bounds.height - 0.7)

        // Check immediately again after stretching — fuse on first physical contact!
        if tryBridgeToCardBelow(bd, eff: eff) {
          continue
        }
      } else {
        // SNAP! Detach the elongated hanging drop (whether small gocciolina or heavy gocciolona!)
        let detachX = bd.x
        let tipY = bounds.height + min(14.0, bd.tipOffsetY * 0.72)
        let dropVol: CGFloat
        let remnant: CGFloat
        if bd.volume >= 3.8 {
          dropVol = bd.volume * 0.80
          remnant = bd.volume - dropVol
        } else {
          dropVol = bd.volume
          remnant = 0
        }

        if remnant < 0.70 {
          if let idx = bottomDrops.firstIndex(where: { $0 === bd }) {
            bottomDrops.remove(at: idx)
          }
          bd.layer.removeAllAnimations()
          bd.layer.removeFromSuperlayer()
        } else {
          bd.volume = remnant
          bd.isNecking = false
          bd.neckProgress = 0.0
          bd.hangAge = 0.0
          bd.detachDelay = Double.random(in: 3.0...6.2) / (0.65 + Double(eff) * 0.85)
          bd.applyLayout(cardHeight: bounds.height, animated: true)
          bd.playSwellWobble(strong: false)
        }

        detachAndFall(
          from: CGPoint(x: detachX, y: tipY),
          cardBottomRefY: bounds.height,
          volume: dropVol,
          windLat: windLat,
          isSnow: false
        )
      }
    }
  }

  // MARK: - Snow: Unified Top-Border-Only Physics (Same Principles as Rain, Strictly Top Edge!)

  /// Bimodal snowflake mass distribution scaled directly by snowfall intensity (`eff` 0.06..1.0):
  /// - Light flurries: delicate tiny powdery grains (`~84%`) + occasional medium flakes (`~16%`).
  /// - Heavy snow: plentiful fine flakes + rich medium crystalline flakes + chunky big clumps!
  private func sampleIncomingSnowVolume(eff: CGFloat) -> CGFloat {
    let roll = CGFloat.random(in: 0..<1)
    let bigClumpChance = max(0.0, (eff - 0.22) * 0.14) // 0% flurries -> ~4% moderate -> ~11% heavy snow
    let mediumChance = 0.15 + eff * 0.17               // ~16% flurries -> ~32% heavy snow

    if roll < bigClumpChance {
      // Big heavy wet-snow clump ("chicco grande" / fioccone) in stronger snow
      return CGFloat.random(in: 3.20...(4.40 + eff * 2.20))
    } else if roll < bigClumpChance + mediumChance {
      // Medium fluffy crystalline snowflake
      return CGFloat.random(in: 1.20...(2.35 + eff * 0.45))
    } else {
      // Crisp tiny powdery snowflake (always stays delicate and fine!)
      return CGFloat.random(in: 0.26...0.95)
    }
  }

  /// Highest existing snow crest (in local points above the top glass lip) near `x`.
  private func snowCrestHeight(near x: CGFloat) -> CGFloat {
    var maxH: CGFloat = 0
    for se in snowEntities {
      if abs(se.x - x) <= se.visualHalfWidth + 4.0 {
        maxH = max(maxH, se.layerSize.height * 0.68)
      }
    }
    return maxH
  }

  private func spawnIncomingSnowflake(eff: CGFloat, windLat: CGFloat) {
    let snowVol = sampleIncomingSnowVolume(eff: eff)
    // Tiny flakes scatter freely along the top rim; larger flakes lean toward per-card non-uniform hotspots
    let landX = sampleNonUniformTopX(hotspotBias: snowVol < 1.15 ? 0.44 : 0.68)

    // Never draw sky snowflakes flying through the body of a card directly above!
    var startH = CGFloat.random(in: 52...102)
    if let gapAbove = findGapAbove(localX: landX) {
      if gapAbove < 26.0 {
        // Card sits tightly under another card: receives lighter wind-drifted snowfall inside the gap
        if CGFloat.random(in: 0..<1) < 0.56 { return }
        startH = max(7.0, gapAbove - 1.5)
      } else {
        startH = min(startH, gapAbove - 2.0)
      }
    }

    let sz = Self.fallingSnowSize(for: snowVol)
    let crestH = snowCrestHeight(near: landX)
    let landY = 0.7 - crestH - sz.height * 0.28

    // Gentle snow flutter on tiny flakes; steadier wind-slanted descent on heavy wet clumps
    let flutterScale: CGFloat = snowVol < 1.15 ? 1.0 : (snowVol < 3.10 ? 0.65 : 0.35)
    let gapFactor = min(1.0, startH / 64.0)
    let startDrift = -windLat * startH * 0.44 + CGFloat.random(in: -10...10) * flutterScale * gapFactor
    let swayDir: CGFloat = Bool.random() ? 1.0 : -1.0
    let swayAmp = CGFloat.random(in: 5...14) * flutterScale * gapFactor * swayDir

    let p0 = CGPoint(x: landX + startDrift, y: -startH)
    let p1 = CGPoint(x: landX + startDrift * 0.58 + swayAmp, y: -startH * 0.64)
    let p2 = CGPoint(x: landX + startDrift * 0.20 - swayAmp * 0.72, y: -startH * 0.28)
    let p3 = CGPoint(x: landX, y: landY)

    let path = UIBezierPath()
    path.move(to: p0)
    path.addCurve(to: p3, controlPoint1: p1, controlPoint2: p2)

    // Bigger snow clumps & heavier snowfall fall noticeably faster!
    let sizeSpeedBoost = min(0.55, Double(snowVol) * 0.085)
    let intensityBoost = Double(eff) * 0.48
    let fallScale = Double(min(1.0, max(0.32, startH / 74.0)))
    let fallDur = max(0.28, (Double.random(in: 1.38...1.96) - intensityBoost - sizeSpeedBoost) * fallScale)

    let flake = CALayer()
    flake.contents = Self.fallingSnowSprite(for: snowVol)
    flake.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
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
      self.landTopSnow(at: landX, volume: snowVol)
    }

    let pos = CAKeyframeAnimation(keyPath: "position")
    pos.path = path.cgPath
    pos.duration = fallDur
    pos.calculationMode = .paced
    pos.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
    pos.fillMode = .forwards
    pos.isRemovedOnCompletion = false

    let alpha = CAKeyframeAnimation(keyPath: "opacity")
    alpha.values = [0.0, 0.88, 0.96]
    alpha.keyTimes = [0.0, 0.24, 1.0]
    alpha.duration = fallDur
    alpha.fillMode = .forwards
    alpha.isRemovedOnCompletion = false

    let spinDir: CGFloat = Bool.random() ? 1.0 : -1.0
    let spin = CABasicAnimation(keyPath: "transform.rotation.z")
    spin.fromValue = CGFloat.random(in: -0.6...0.6)
    spin.toValue = spinDir * CGFloat.random(in: 0.7...2.2)
    spin.duration = fallDur

    flake.add(pos, forKey: "flakeFall")
    flake.add(alpha, forKey: "flakeFade")
    flake.add(spin, forKey: "flakeSpin")
    CATransaction.commit()
  }

  private func animateQuickMergeSnow(from startPt: CGPoint, to endPt: CGPoint, volume: CGFloat) {
    let sz = Self.fallingSnowSize(for: volume)
    let join = CALayer()
    join.contents = Self.fallingSnowSprite(for: volume)
    join.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height * 0.86)
    join.position = endPt
    join.opacity = 0.0
    cardFXLayer.addSublayer(join)

    let dur: CFTimeInterval = 0.22
    CATransaction.begin()
    CATransaction.setCompletionBlock { [weak join] in
      join?.removeFromSuperlayer()
    }
    let slide = CABasicAnimation(keyPath: "position")
    slide.fromValue = NSValue(cgPoint: startPt)
    slide.toValue = NSValue(cgPoint: endPt)
    slide.duration = dur
    slide.timingFunction = CAMediaTimingFunction(name: .easeOut)
    slide.fillMode = .both
    slide.isRemovedOnCompletion = false

    let sx = CAKeyframeAnimation(keyPath: "transform.scale.x")
    sx.values = [0.95, 1.24, 0.50]
    sx.keyTimes = [0.0, 0.52, 1.0]
    sx.duration = dur

    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = [0.92, 0.78, 0.0]
    fade.keyTimes = [0.0, 0.60, 1.0]
    fade.duration = dur
    fade.fillMode = .both
    fade.isRemovedOnCompletion = false

    join.add(slide, forKey: "sMergeSlide")
    join.add(sx, forKey: "sMergeStretch")
    join.add(fade, forKey: "sMergeFade")
    CATransaction.commit()
  }

  private func landTopSnow(at rawX: CGFloat, volume addVol: CGFloat) {
    guard isCardEdge, bounds.width > 48 else { return }
    let range = cardTopRange()
    let x = max(range.leftX, min(range.rightX, rawX))

    if addVol >= 2.2 {
      let puffStrength = min(1.45, 0.55 + addVol * 0.12)
      spawnMicroSplash(at: CGPoint(x: x, y: 0.2), intensity: puffStrength, isSnow: true)
    }

    var best: TopSnowEntity?
    var bestDist: CGFloat = .greatestFiniteMagnitude
    // Fine snowflakes stay crisp and distinct until they physically touch a neighbor!
    let extraReach: CGFloat = addVol < 1.15 ? 2.4 : 6.2
    for se in snowEntities {
      let dist = abs(se.x - x)
      let capture = se.visualHalfWidth + extraReach
      if dist <= capture && dist < bestDist {
        bestDist = dist
        best = se
      }
    }

    if best == nil && snowEntities.count >= Self.maxTopSnowEntities {
      for se in snowEntities {
        let dist = abs(se.x - x)
        if dist < 34.0 && dist < bestDist {
          bestDist = dist
          best = se
        }
      }
    }

    if let target = best {
      let totalVol = min(26.0, target.volume + addVol)
      let newX = (target.x * target.volume + x * addVol) / max(0.01, target.volume + addVol)
      target.x = max(range.leftX, min(range.rightX, newX))
      target.volume = totalVol

      if abs(target.x - x) > 1.5 {
        animateQuickMergeSnow(
          from: CGPoint(x: x, y: -target.layerSize.height * 0.30),
          to: CGPoint(x: target.x, y: -target.layerSize.height * 0.34),
          volume: addVol
        )
      }

      target.applyLayout(animated: true)
      target.playMergeJiggle(strong: addVol >= 2.4)
      coalesceTouchingSnowEntities(around: target)
    } else if snowEntities.count < Self.maxTopSnowEntities {
      let se = TopSnowEntity(x: x, volume: addVol)
      cardFXLayer.addSublayer(se.layer)
      se.applyLayout(animated: false)
      se.playLandingPop()
      snowEntities.append(se)

      coalesceTouchingSnowEntities(around: se)
    }
  }

  @discardableResult
  private func coalesceTouchingSnowEntities(around seed: TopSnowEntity) -> TopSnowEntity {
    let range = cardTopRange()
    var current = seed

    while true {
      var matchIdx: Int?
      for (idx, other) in snowEntities.enumerated() {
        if other === current { continue }
        let touch = (current.visualHalfWidth + other.visualHalfWidth) * 0.88 + 2.5
        if abs(other.x - current.x) < touch {
          matchIdx = idx
          break
        }
      }
      guard let idx = matchIdx else { break }

      let other = snowEntities[idx]
      let survivor = other.volume > current.volume ? other : current
      let absorbed = survivor === other ? current : other

      if let rIdx = snowEntities.firstIndex(where: { $0 === absorbed }) {
        snowEntities.remove(at: rIdx)
      }

      let combined = min(26.0, survivor.volume + absorbed.volume)
      let weightedX = (survivor.x * survivor.volume + absorbed.x * absorbed.volume) / max(0.01, survivor.volume + absorbed.volume)
      survivor.x = max(range.leftX, min(range.rightX, weightedX))
      survivor.volume = combined

      // Animate the absorbed snow mound smoothly merging into the unified snowdrift!
      let absLayer = absorbed.layer
      let startPt = absLayer.position
      let endPt = CGPoint(x: survivor.x, y: 0.9)
      absLayer.opacity = 0.0
      let dur: CFTimeInterval = 0.25

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak absLayer] in
        absLayer?.removeFromSuperlayer()
      }
      let slide = CABasicAnimation(keyPath: "position")
      slide.fromValue = NSValue(cgPoint: startPt)
      slide.toValue = NSValue(cgPoint: endPt)
      slide.duration = dur
      slide.timingFunction = CAMediaTimingFunction(name: .easeOut)
      slide.fillMode = .both
      slide.isRemovedOnCompletion = false

      let squish = CABasicAnimation(keyPath: "transform.scale.x")
      squish.fromValue = 1.0
      squish.toValue = 0.58
      squish.duration = dur

      let fade = CAKeyframeAnimation(keyPath: "opacity")
      fade.values = [0.95, 0.80, 0.0]
      fade.keyTimes = [0.0, 0.58, 1.0]
      fade.duration = dur
      fade.fillMode = .both
      fade.isRemovedOnCompletion = false

      absLayer.add(slide, forKey: "snowEntSlide")
      absLayer.add(squish, forKey: "snowEntSquish")
      absLayer.add(fade, forKey: "snowEntFade")
      CATransaction.commit()

      survivor.applyLayout(animated: true)
      survivor.playMergeJiggle(strong: absorbed.volume >= 2.0)
      current = survivor
    }

    return current
  }

  /// Keeps heavy top-edge snowdrifts dynamic and alive via subtle wind-blown spindrift wisps
  /// lifting off tall crests — snow NEVER slides along the left/right edges or hangs underneath!
  private func stepTopSnowEquilibrium(dt: CGFloat, eff: CGFloat, windLat: CGFloat) {
    guard !snowEntities.isEmpty else { return }
    let windMag = abs(windLat)
    for se in snowEntities {
      guard se.volume >= 15.5 else { continue }
      se.shedAge += CFTimeInterval(dt) * (0.65 + Double(eff) * 0.60 + Double(windMag) * 0.70)
      if se.shedAge >= 4.2 && snowShedCooldown <= 0 {
        se.shedAge = 0
        snowShedCooldown = Double.random(in: 1.6...3.4) / (0.7 + Double(eff) * 0.6)
        let shedVol = CGFloat.random(in: 1.4...2.6)
        se.volume = max(12.0, se.volume - shedVol)
        se.applyLayout(animated: true)
        se.playMergeJiggle(strong: false)

        let crestY = -se.layerSize.height * 0.65
        spawnWindSpindriftPuff(
          from: CGPoint(x: se.x + CGFloat.random(in: -se.visualHalfWidth * 0.4...se.visualHalfWidth * 0.4), y: crestY),
          windLat: windLat
        )
      }
    }
  }

  private func spawnWindSpindriftPuff(from origin: CGPoint, windLat: CGFloat) {
    let dir: CGFloat = abs(windLat) > 0.08 ? (windLat >= 0 ? 1.0 : -1.0) : (Bool.random() ? 1.0 : -1.0)
    let count = Int.random(in: 2...4)
    for _ in 0..<count {
      let puff = CALayer()
      let sz = CGFloat.random(in: 3.0...5.5)
      puff.contents = Self.fallingSnowSmallSprite
      puff.bounds = CGRect(x: 0, y: 0, width: sz, height: sz)
      puff.position = origin
      puff.opacity = 0.0
      cardFXLayer.addSublayer(puff)

      let dx = dir * CGFloat.random(in: 18...44) * (0.6 + abs(windLat) * 0.8)
      let dy = CGFloat.random(in: -14...4)
      let endPt = CGPoint(x: origin.x + dx, y: origin.y + dy)
      let ctrlPt = CGPoint(x: origin.x + dx * 0.48, y: origin.y - CGFloat.random(in: 8...18))
      let dur = Double.random(in: 0.55...0.95)

      let path = UIBezierPath()
      path.move(to: origin)
      path.addQuadCurve(to: endPt, controlPoint: ctrlPt)

      CATransaction.begin()
      CATransaction.setCompletionBlock { [weak puff] in
        puff?.removeFromSuperlayer()
      }
      let pos = CAKeyframeAnimation(keyPath: "position")
      pos.path = path.cgPath
      pos.duration = dur
      pos.timingFunction = CAMediaTimingFunction(name: .easeOut)
      pos.fillMode = .both
      pos.isRemovedOnCompletion = false

      let op = CAKeyframeAnimation(keyPath: "opacity")
      op.values = [0.80, 0.55, 0.0]
      op.keyTimes = [0.0, 0.45, 1.0]
      op.duration = dur
      op.fillMode = .both
      op.isRemovedOnCompletion = false

      puff.add(pos, forKey: "spindriftPos")
      puff.add(op, forKey: "spindriftFade")
      CATransaction.commit()
    }
  }

  // MARK: - Wind-Tilted Cascade Fall, Gap Occlusion & Card-to-Card Handoff

  /// Returns the open vertical gap (in points) above this card at `localX` if another card sits
  /// directly above it, or `nil` if unobstructed sky is above. Prevents sky drops from drawing
  /// across the text/body of an upper card!
  private func findGapAbove(localX: CGFloat) -> CGFloat? {
    guard let win = self.window else { return nil }
    let selfRect = currentWindowFrame()
    guard !selfRect.isNull else { return nil }
    let selfTopX = selfRect.minX + localX
    let selfTopY = selfRect.minY
    var minGap: CGFloat?

    for other in activePeerCards() {
      if other === self { continue }
      guard other.isCardEdge, other.window === win, !other.isHidden, other.alpha > 0.05 else {
        continue
      }
      let otherRect = other.currentWindowFrame()
      guard !otherRect.isNull, otherRect.width > 48, otherRect.height > 24 else { continue }
      guard selfTopX >= otherRect.minX - 10.0 && selfTopX <= otherRect.maxX + 10.0 else {
        continue
      }
      let gap = selfTopY - otherRect.maxY
      if gap >= 0 && gap < 120.0 {
        if let cur = minGap {
          minGap = min(cur, gap)
        } else {
          minGap = gap
        }
      }
    }
    return minGap
  }

  /// Returns the highest water surface Y (in window coordinates) near `localX` on this card's
  /// top rim — accounting for any large dome/coagulo sitting on top — so a hanging drop from
  /// the card above fuses IMMEDIATELY upon physical contact!
  func topSurfaceYInWindow(near localX: CGFloat) -> CGFloat {
    let selfRect = currentWindowFrame()
    guard !selfRect.isNull else { return .greatestFiniteMagnitude }
    let rimWinY = selfRect.minY
    var highestDropHeight: CGFloat = 0
    for ent in topEntities {
      if abs(ent.x - localX) <= ent.visualHalfWidth + 6.0 {
        highestDropHeight = max(highestDropHeight, ent.layerSize.height * 0.84)
      }
    }
    return rimWinY - highestDropHeight
  }

  /// Finds the nearest card directly below this card's bottom edge (including tight 10-16pt gaps!).
  private func findCardBelow(
    refLocalPoint: CGPoint,
    windDriftPerPt: CGFloat
  ) -> (target: WeatherSkyMetalView, localX: CGFloat, endPointInSelf: CGPoint, distance: CGFloat)? {
    guard let win = self.window else { return nil }
    let selfRect = currentWindowFrame()
    guard !selfRect.isNull else { return nil }
    let refWinX = selfRect.minX + refLocalPoint.x
    let refWinY = selfRect.minY + refLocalPoint.y

    var bestTarget: WeatherSkyMetalView?
    var bestLocalX: CGFloat = 0
    var bestEndInSelf: CGPoint = refLocalPoint
    var bestDist: CGFloat = .greatestFiniteMagnitude

    for other in activePeerCards() {
      if other === self { continue }
      guard other.isCardEdge, other.window === win, !other.isHidden, other.alpha > 0.05 else {
        continue
      }
      let otherRect = other.currentWindowFrame()
      guard !otherRect.isNull, otherRect.width > 48, otherRect.height > 24 else { continue }
      let dist = otherRect.minY - refWinY
      guard dist > 2.0 && dist <= 320.0 else { continue }

      let projectedWinX = refWinX + windDriftPerPt * dist
      guard projectedWinX >= otherRect.minX - 8.0 && projectedWinX <= otherRect.maxX + 8.0 else {
        continue
      }

      if dist < bestDist {
        bestDist = dist
        bestTarget = other
        let otherRange = other.cardTopRange()
        let rawLocalX = projectedWinX - otherRect.minX
        let clampedX = max(otherRange.leftX, min(otherRange.rightX, rawLocalX))
        bestLocalX = clampedX
        bestEndInSelf = CGPoint(
          x: (otherRect.minX + clampedX) - selfRect.minX,
          y: otherRect.minY - selfRect.minY
        )
      }
    }

    if let target = bestTarget {
      return (target, bestLocalX, bestEndInSelf, bestDist)
    }
    return nil
  }

  private func detachAndFall(
    from detachPt: CGPoint,
    cardBottomRefY: CGFloat,
    volume: CGFloat,
    windLat: CGFloat,
    isSnow: Bool
  ) {
    guard window != nil else { return }

    let windDriftPerPt: CGFloat = isSnow ? (windLat * 0.42) : (windLat * 0.24)
    let below = findCardBelow(
      refLocalPoint: CGPoint(x: detachPt.x, y: cardBottomRefY),
      windDriftPerPt: windDriftPerPt
    )

    let fallLayer = CALayer()
    if isSnow {
      let sz = max(6.0, min(10.5, 5.2 + volume))
      fallLayer.contents = Self.snowSprite
      fallLayer.bounds = CGRect(x: 0, y: 0, width: sz, height: sz)
    } else {
      let sz = Self.fallingDropSize(for: volume)
      fallLayer.contents = Self.fallingDropSprite(for: volume)
      fallLayer.bounds = CGRect(x: 0, y: 0, width: sz.width, height: sz.height)
    }
    cardFXLayer.addSublayer(fallLayer)

    if let hit = below {
      let endPt = hit.endPointInSelf
      // Ensure startPt stays above the target card's top border even on very tight vertical gaps
      let startPt = CGPoint(x: detachPt.x, y: min(detachPt.y, endPt.y - 3.0))
      let travelY = max(4.0, endPt.y - startPt.y)

      fallLayer.position = endPt
      fallLayer.opacity = 0.96

      let gravity: Double = isSnow ? 520.0 : (1100.0 + Double(min(volume, 10.0)) * 45.0)
      let dur = max(0.10, min(0.62, sqrt(2.0 * Double(travelY) / gravity)))
      let targetView = hit.target
      let targetX = hit.localX
      let handoffVol = isSnow ? max(0.8, volume * 0.78) : max(0.65, volume * 0.92)
      let gen = simGeneration

      let path = UIBezierPath()
      path.move(to: startPt)
      let midX = startPt.x + (endPt.x - startPt.x) * 0.35
      let midY = startPt.y + travelY * 0.44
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

      let dur: CFTimeInterval = isSnow ? Double.random(in: 0.85...1.15) : max(0.46, Double.random(in: 0.56...0.80) - Double(min(volume, 8.0)) * 0.02)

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
      fade.values = [0.94, 0.78, 0.36, 0.0]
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

  /// Receives a cascading water drop (small droplet OR heavy gocciolona) or snow puff from
  /// an upper card onto this card's top border, applying the exact same border physics!
  func receiveDrop(localX: CGFloat, volume: CGFloat, isSnow: Bool) {
    guard isCardEdge, bounds.width > 48, window != nil, !isExternallyPaused else { return }
    if isSnow {
      guard targetKind == "snow" else { return }
      landTopSnow(at: localX, volume: volume)
    } else {
      guard targetKind == "rain" || targetKind == "storm" else { return }
      landTopDrop(at: localX, volume: volume, fromCascade: true)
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

    // 3. Solar glow (Day / Twilight)
    celestialLayer.contents = Self.haloSprite
    celestialLayer.contentsGravity = .resizeAspect
    celestialLayer.opacity = 0
    layer.addSublayer(celestialLayer)

    // 4. Twinkling starfield emitter (behind the Moon so stars never shine through the lunar disc)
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

    // 4b. Photorealistic Night Moon + soft silvery atmospheric corona (above stars, behind clouds!)
    moonGlowLayer.contents = Self.moonHaloSprite
    moonGlowLayer.contentsGravity = .resizeAspect
    moonGlowLayer.opacity = 0
    layer.addSublayer(moonGlowLayer)

    moonLayer.contentsGravity = .resizeAspect
    moonLayer.opacity = 0
    layer.addSublayer(moonLayer)

    // 5. Soft drifting clouds emitter (drifts naturally in front of the Moon!)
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

    // 9. 3-plane active snow emitter (fine grains -> crystalline flakes -> big fluffy clumps, drifted by windX)
    snowEmitter.emitterShape = .line
    snowEmitter.emitterMode = .outline
    snowEmitter.renderMode = .unordered
    snowEmitter.birthRate = 0
    snowEmitter.emitterCells = [
      makeSnowCell(name: "s0", contents: Self.fallingSnowSmallSprite,  birthRate: 18, velocity: 46, scale: 0.085, alpha: 0.48, spin: 0.4),
      makeSnowCell(name: "s1", contents: Self.fallingSnowMediumSprite, birthRate: 13, velocity: 70, scale: 0.095, alpha: 0.74, spin: 0.8),
      makeSnowCell(name: "s2", contents: Self.fallingSnowHeavySprite,  birthRate: 7,  velocity: 98, scale: 0.125, alpha: 0.90, spin: 0.5),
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

    // 11. Card-border layer (active ONLY when isCardEdge == true)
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
    contents: CGImage?,
    birthRate: Float,
    velocity: CGFloat,
    scale: CGFloat,
    alpha: CGFloat,
    spin: CGFloat
  ) -> CAEmitterCell {
    let cell = CAEmitterCell()
    cell.name = name
    cell.contents = contents ?? Self.snowSprite
    cell.birthRate = birthRate
    cell.lifetime = 24.0
    cell.lifetimeRange = 4.0
    cell.velocity = velocity
    cell.velocityRange = velocity * 0.22
    cell.xAcceleration = 0
    cell.yAcceleration = 3.5
    cell.emissionLongitude = .pi
    cell.emissionRange = 0.24
    cell.scale = scale
    cell.scaleRange = scale * 0.28
    cell.spin = 0
    cell.spinRange = spin
    cell.alphaRange = 0.18
    cell.color = UIColor(red: 0.96, green: 0.99, blue: 1.0, alpha: alpha).cgColor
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
    moonGlowLayer.isHidden = hideSky
    moonLayer.isHidden = hideSky
    starsEmitter.isHidden = hideSky
    cloudsEmitter.isHidden = hideSky
    fogEmitter.isHidden = hideSky
    lightningLayer.isHidden = hideSky
    rainEmitter.isHidden = hideSky
    snowEmitter.isHidden = hideSky
    vignetteLayer.isHidden = hideSky

    let hideCard = !isCardEdge
    cardFXLayer.isHidden = hideCard

    let t = max(0.0, min(1.0, targetIntensity))

    if isCardEdge {
      starsEmitter.birthRate = 0
      cloudsEmitter.birthRate = 0
      fogEmitter.birthRate = 0
      rainEmitter.birthRate = 0
      snowEmitter.birthRate = 0

      CATransaction.commit()
      lightningLayer.removeAnimation(forKey: "stormFlash")
      lightningLayer.opacity = 0
      updateSimulationDriver()
      return
    }

    skyGradient.colors = palette(for: targetKind, day: targetDayAmount)
    twilightGradient.opacity = Float(targetTwilightAmount * 0.75)

    let isClearish = (targetKind == "clear" || targetKind == "partlyCloudy")
    let isNight = targetDayAmount < 0.55

    // Solar glow appears during day/twilight; at night the dedicated photorealistic Moon takes over!
    let dayGlowFactor = max(0.0, min(1.0, (targetDayAmount - 0.15) / 0.85))
    let clearGlow: CGFloat = targetKind == "clear" ? 0.85 : 0.45
    celestialLayer.opacity = isClearish ? Float(clearGlow * dayGlowFactor) : 0.0
    starsEmitter.birthRate = (isClearish && isNight) ? Float(max(0.0, 1.0 - targetDayAmount * 1.6)) : 0.0

    // Photorealistic Moon with real astronomical phase & atmospheric cloud veiling
    let nightAmount = max(0.0, min(1.0, (0.60 - targetDayAmount) / 0.50))
    let moonSkyVis: CGFloat
    switch targetKind {
    case "clear":        moonSkyVis = 1.00
    case "partlyCloudy": moonSkyVis = 0.74
    case "cloudy":       moonSkyVis = 0.24
    case "snow":         moonSkyVis = 0.14
    default:             moonSkyVis = 0.0
    }
    let moonAlpha = nightAmount * moonSkyVis
    if moonAlpha > 0.01 {
      let bucket = ((Int(round(targetMoonPhase * 24.0)) % 24) + 24) % 24
      if bucket != renderedMoonPhaseBucket || moonLayer.contents == nil {
        renderedMoonPhaseBucket = bucket
        moonLayer.contents = Self.moonSprite(forPhase: targetMoonPhase)
      }
    }
    let lunarIllum = 0.5 * (1.0 - cos(Double(targetMoonPhase) * 2.0 * Double.pi))
    moonLayer.opacity = Float(moonAlpha * 0.96)
    moonGlowLayer.opacity = Float(moonAlpha * CGFloat(0.42 + 0.58 * lunarIllum))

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
      // Expressive snowfall intensity scaling: sparse gentle flurries -> heavy fast big-flake squalls!
      let snowPow = CGFloat(pow(Double(t), 1.32))
      snowEmitter.birthRate = Float(0.05 + snowPow * 2.15)
      snowEmitter.velocity = Float(0.58 + t * 0.76)
      snowEmitter.scale = Float(0.64 + t * 0.62)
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

  // MARK: - Unified Photorealistic Glass-Water Sprite Pipeline

  private enum SessileStyle { case micro, medium, large, coagulo, pool }
  private enum FallingStyle { case small, medium, heavy }
  private enum PendantStyle { case bead, wide, swollen, necking }

  private struct SpecGlint {
    let x: CGFloat
    let y: CGFloat
    let rx: CGFloat
    let ry: CGFloat
    let alpha: CGFloat
  }

  /// Shared 6-pass photorealistic glass-water optical renderer.
  /// Renders ANY continuous closed organic liquid silhouette (single bead, heavy teardrop,
  /// unified undulating rim coagulo, or elongating hanging neck) with unified contact shadow,
  /// dark-to-bright internal refraction, bright lower caustic glow, crisp specular glints,
  /// and translucent fresnel rim highlight — ZERO internal seams between coalesced drops!
  private static func renderGlassLiquidSprite(
    width: Int,
    height: Int,
    path: CGPath,
    specGlints: [SpecGlint],
    causticCenter: CGPoint,
    causticRadiusX: CGFloat,
    causticRadiusY: CGFloat,
    strokeWidth: CGFloat
  ) -> CGImage? {
    let w = CGFloat(width)
    let h = CGFloat(height)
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

    let bbox = path.boundingBoxOfPath

    // 1. Soft dark contact shadow behind silhouette
    ctx.saveGState()
    ctx.setShadow(
      offset: CGSize(width: 0, height: -max(1.2, h * 0.025)),
      blur: max(3.0, min(w, h) * 0.075),
      color: UIColor(red: 0.0, green: 0.02, blue: 0.06, alpha: 0.42).cgColor
    )
    ctx.addPath(path)
    ctx.setFillColor(UIColor(red: 0.02, green: 0.06, blue: 0.12, alpha: 0.16).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // 2. Clip to the single unified liquid body
    ctx.saveGState()
    ctx.addPath(path)
    ctx.clip()

    // 3. Optical top-to-bottom internal refraction gradient (dark sky refraction -> clear glass -> luminous bottom)
    if let bodyGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 0.03, green: 0.08, blue: 0.16, alpha: 0.42).cgColor,
        UIColor(red: 0.68, green: 0.84, blue: 0.98, alpha: 0.10).cgColor,
        UIColor(red: 0.82, green: 0.93, blue: 1.00, alpha: 0.36).cgColor,
        UIColor(red: 0.96, green: 0.99, blue: 1.00, alpha: 0.72).cgColor,
      ] as CFArray,
      locations: [0.0, 0.42, 0.76, 1.0]
    ) {
      ctx.drawLinearGradient(
        bodyGrad,
        start: CGPoint(x: bbox.midX, y: bbox.maxY),
        end: CGPoint(x: bbox.midX, y: bbox.minY),
        options: []
      )
    }

    // 4. Lower internal caustic light pool (elliptical to match wide puddles or tall drops naturally)
    if let causticGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 0.93, green: 0.98, blue: 1.0, alpha: 0.56).cgColor,
        UIColor(red: 0.88, green: 0.96, blue: 1.0, alpha: 0.18).cgColor,
        UIColor(red: 0.92, green: 0.97, blue: 1.0, alpha: 0.0).cgColor,
      ] as CFArray,
      locations: [0.0, 0.55, 1.0]
    ) {
      ctx.saveGState()
      ctx.translateBy(x: causticCenter.x, y: causticCenter.y)
      ctx.scaleBy(x: max(1.0, causticRadiusX), y: max(1.0, causticRadiusY))
      ctx.drawRadialGradient(
        causticGrad,
        startCenter: .zero,
        startRadius: 0,
        endCenter: .zero,
        endRadius: 1.0,
        options: []
      )
      ctx.restoreGState()
    }

    // 5. Crisp specular reflection glints following the surface curvature
    for g in specGlints {
      if let specGrad = CGGradient(
        colorsSpace: colorSpace,
        colors: [
          UIColor(white: 1.0, alpha: g.alpha).cgColor,
          UIColor(white: 1.0, alpha: g.alpha * 0.32).cgColor,
          UIColor(white: 1.0, alpha: 0.0).cgColor,
        ] as CFArray,
        locations: [0.0, 0.45, 1.0]
      ) {
        ctx.saveGState()
        ctx.translateBy(x: g.x, y: g.y)
        ctx.scaleBy(x: max(1.0, g.rx), y: max(1.0, g.ry))
        ctx.drawRadialGradient(
          specGrad,
          startCenter: .zero,
          startRadius: 0,
          endCenter: .zero,
          endRadius: 1.0,
          options: []
        )
        ctx.restoreGState()
      }
    }

    ctx.restoreGState()

    // 6. Delicate unified fresnel rim outline
    ctx.addPath(path)
    ctx.setStrokeColor(UIColor(red: 0.88, green: 0.96, blue: 1.0, alpha: 0.36).cgColor)
    ctx.setLineWidth(strokeWidth)
    ctx.strokePath()

    return ctx.makeImage()
  }

  /// Generates ONE continuous seamless sessile droplet or coalesced liquid coagulo resting on a flat glass rim.
  /// Note: CoreGraphics context uses Y-up (`y = baseY` is the flat glass contact line at the bottom).
  private static func makeSessileSprite(width: Int, height: Int, style: SessileStyle, flipX: Bool) -> CGImage? {
    let w = CGFloat(width)
    let h = CGFloat(height)
    let padX = w * 0.08
    let baseY = h * 0.11
    let spanW = w - padX * 2.0
    let maxH = h * 0.78

    func px(_ u: CGFloat) -> CGFloat {
      let uu = flipX ? (1.0 - u) : u
      return padX + uu * spanW
    }
    func py(_ v: CGFloat) -> CGFloat {
      return baseY + v * maxH
    }

    let path = CGMutablePath()
    var glints: [SpecGlint] = []

    switch style {
    case .micro:
      // Plump nearly-spherical sessile micro-drop hugging the rim
      path.move(to: CGPoint(x: px(0.14), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.50), y: py(0.96)),
        control1: CGPoint(x: px(0.00), y: py(0.42)),
        control2: CGPoint(x: px(0.16), y: py(0.96))
      )
      path.addCurve(
        to: CGPoint(x: px(0.86), y: py(0.0)),
        control1: CGPoint(x: px(0.84), y: py(0.96)),
        control2: CGPoint(x: px(1.00), y: py(0.42))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.14), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.04)))
      path.closeSubpath()
      glints = [
        SpecGlint(x: px(0.36), y: py(0.68), rx: w * 0.09, ry: h * 0.08, alpha: 0.96),
        SpecGlint(x: px(0.62), y: py(0.24), rx: w * 0.05, ry: h * 0.045, alpha: 0.52),
      ]

    case .medium:
      // Medium plump slightly asymmetric sessile bead flattened gently by gravity
      path.move(to: CGPoint(x: px(0.10), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.46), y: py(0.94)),
        control1: CGPoint(x: px(-0.02), y: py(0.42)),
        control2: CGPoint(x: px(0.14), y: py(0.94))
      )
      path.addCurve(
        to: CGPoint(x: px(0.90), y: py(0.0)),
        control1: CGPoint(x: px(0.82), y: py(0.94)),
        control2: CGPoint(x: px(1.02), y: py(0.44))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.10), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.03)))
      path.closeSubpath()
      glints = [
        SpecGlint(x: px(0.34), y: py(0.66), rx: w * 0.085, ry: h * 0.075, alpha: 0.96),
        SpecGlint(x: px(0.66), y: py(0.24), rx: w * 0.055, ry: h * 0.045, alpha: 0.50),
      ]

    case .large:
      // Heavy "gocciolona" dome resting on the rim — broader gravity-settled profile, ONE smooth body
      path.move(to: CGPoint(x: px(0.08), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.44), y: py(0.94)),
        control1: CGPoint(x: px(-0.02), y: py(0.46)),
        control2: CGPoint(x: px(0.16), y: py(0.95))
      )
      path.addCurve(
        to: CGPoint(x: px(0.92), y: py(0.0)),
        control1: CGPoint(x: px(0.78), y: py(0.93)),
        control2: CGPoint(x: px(1.02), y: py(0.44))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.08), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.03)))
      path.closeSubpath()
      glints = [
        SpecGlint(x: px(0.31), y: py(0.68), rx: w * 0.085, ry: h * 0.075, alpha: 0.96),
        SpecGlint(x: px(0.56), y: py(0.72), rx: w * 0.045, ry: h * 0.04, alpha: 0.48),
        SpecGlint(x: px(0.68), y: py(0.23), rx: w * 0.05, ry: h * 0.045, alpha: 0.50),
      ]

    case .coagulo:
      // Single unified organic coalesced liquid cushion (gentle smooth asymmetric crest — ZERO lobes/seams!)
      path.move(to: CGPoint(x: px(0.05), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.34), y: py(0.92)),
        control1: CGPoint(x: px(-0.02), y: py(0.48)),
        control2: CGPoint(x: px(0.12), y: py(0.94))
      )
      path.addCurve(
        to: CGPoint(x: px(0.70), y: py(0.80)),
        control1: CGPoint(x: px(0.50), y: py(0.90)),
        control2: CGPoint(x: px(0.58), y: py(0.84))
      )
      path.addCurve(
        to: CGPoint(x: px(0.95), y: py(0.0)),
        control1: CGPoint(x: px(0.86), y: py(0.74)),
        control2: CGPoint(x: px(1.01), y: py(0.40))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.05), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.03)))
      path.closeSubpath()
      glints = [
        SpecGlint(x: px(0.26), y: py(0.67), rx: w * 0.068, ry: h * 0.075, alpha: 0.95),
        SpecGlint(x: px(0.64), y: py(0.58), rx: w * 0.052, ry: h * 0.055, alpha: 0.70),
        SpecGlint(x: px(0.48), y: py(0.22), rx: w * 0.05, ry: h * 0.045, alpha: 0.45),
      ]

    case .pool:
      // Wide heavy unified rim meniscus pool with subtle natural organic thickness variation
      path.move(to: CGPoint(x: px(0.04), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.28), y: py(0.88)),
        control1: CGPoint(x: px(-0.01), y: py(0.50)),
        control2: CGPoint(x: px(0.10), y: py(0.92))
      )
      path.addCurve(
        to: CGPoint(x: px(0.58), y: py(0.78)),
        control1: CGPoint(x: px(0.42), y: py(0.85)),
        control2: CGPoint(x: px(0.48), y: py(0.76))
      )
      path.addCurve(
        to: CGPoint(x: px(0.80), y: py(0.86)),
        control1: CGPoint(x: px(0.68), y: py(0.80)),
        control2: CGPoint(x: px(0.74), y: py(0.88))
      )
      path.addCurve(
        to: CGPoint(x: px(0.96), y: py(0.0)),
        control1: CGPoint(x: px(0.90), y: py(0.82)),
        control2: CGPoint(x: px(1.01), y: py(0.44))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.04), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.025)))
      path.closeSubpath()
      glints = [
        SpecGlint(x: px(0.22), y: py(0.64), rx: w * 0.055, ry: h * 0.072, alpha: 0.94),
        SpecGlint(x: px(0.50), y: py(0.56), rx: w * 0.048, ry: h * 0.052, alpha: 0.62),
        SpecGlint(x: px(0.76), y: py(0.62), rx: w * 0.046, ry: h * 0.062, alpha: 0.80),
      ]
    }

    return renderGlassLiquidSprite(
      width: width,
      height: height,
      path: path,
      specGlints: glints,
      causticCenter: CGPoint(x: px(0.50), y: py(0.19)),
      causticRadiusX: spanW * 0.38,
      causticRadiusY: maxH * 0.28,
      strokeWidth: max(1.1, min(w, h) * 0.018)
    )
  }

  /// Generates photorealistic side-clinging liquid meniscus hugging a vertical card edge:
  /// flat vertical contact line on the inner side (`x = edgeX`), smooth rounded gravity-sagged
  /// outer bulge on the exterior — never pointy at the top, never poking into card text!
  private static func makeSideClingSprite(width: Int, height: Int, isLeft: Bool, heavy: Bool) -> CGImage? {
    let w = CGFloat(width)
    let h = CGFloat(height)
    let edgeX: CGFloat = isLeft ? (w * 0.89) : (w * 0.11)
    let outDir: CGFloat = isLeft ? -1.0 : 1.0
    let reach: CGFloat = w * 0.78

    func sx(_ depth: CGFloat) -> CGFloat {
      return edgeX + outDir * depth * reach
    }

    let path = CGMutablePath()
    let topY = h * 0.90
    let botY = h * 0.08
    let bellyY = heavy ? (h * 0.34) : (h * 0.42)

    path.move(to: CGPoint(x: edgeX, y: topY))
    path.addLine(to: CGPoint(x: edgeX, y: botY))
    // Smooth lower gravity-sagged bulge
    path.addCurve(
      to: CGPoint(x: sx(0.96), y: bellyY),
      control1: CGPoint(x: sx(0.54), y: botY - h * 0.02),
      control2: CGPoint(x: sx(0.98), y: botY + (bellyY - botY) * 0.45)
    )
    // Smooth tapered upper shoulder hugging back onto the vertical glass rim
    path.addCurve(
      to: CGPoint(x: edgeX, y: topY),
      control1: CGPoint(x: sx(0.92), y: bellyY + (topY - bellyY) * 0.48),
      control2: CGPoint(x: sx(0.32), y: topY - h * 0.04)
    )
    path.closeSubpath()

    let glints: [SpecGlint] = [
      SpecGlint(x: sx(0.54), y: h * 0.52, rx: w * 0.12, ry: h * 0.09, alpha: 0.96),
      SpecGlint(x: sx(0.36), y: h * 0.24, rx: w * 0.07, ry: h * 0.055, alpha: 0.54),
    ]

    return renderGlassLiquidSprite(
      width: width,
      height: height,
      path: path,
      specGlints: glints,
      causticCenter: CGPoint(x: sx(0.46), y: h * 0.22),
      causticRadiusX: w * 0.28,
      causticRadiusY: h * 0.18,
      strokeWidth: max(1.1, min(w, h) * 0.020)
    )
  }

  /// Generates natural softly-rounded free-falling droplet shapes by mass (blunt rounded top,
  /// fuller plump lower belly — never a sharp cartoon triangle/needle tip!).
  private static func makeFallingDropSprite(width: Int, height: Int, style: FallingStyle) -> CGImage? {
    let w = CGFloat(width)
    let h = CGFloat(height)
    let path = CGMutablePath()
    var glints: [SpecGlint] = []

    switch style {
    case .small:
      // Crisp plump round droplet
      let rect = CGRect(x: w * 0.14, y: h * 0.12, width: w * 0.72, height: h * 0.76)
      path.addEllipse(in: rect)
      glints = [
        SpecGlint(x: w * 0.38, y: h * 0.68, rx: w * 0.10, ry: h * 0.09, alpha: 0.96),
        SpecGlint(x: w * 0.60, y: h * 0.30, rx: w * 0.055, ry: h * 0.05, alpha: 0.54),
      ]

    case .medium:
      // Softly-rounded ovoid raindrop (rounded upper crown, fuller lower belly)
      path.move(to: CGPoint(x: w * 0.50, y: h * 0.89))
      path.addCurve(
        to: CGPoint(x: w * 0.85, y: h * 0.42),
        control1: CGPoint(x: w * 0.74, y: h * 0.89),
        control2: CGPoint(x: w * 0.86, y: h * 0.64)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.50, y: h * 0.10),
        control1: CGPoint(x: w * 0.84, y: h * 0.20),
        control2: CGPoint(x: w * 0.70, y: h * 0.10)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.15, y: h * 0.42),
        control1: CGPoint(x: w * 0.30, y: h * 0.10),
        control2: CGPoint(x: w * 0.16, y: h * 0.20)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.50, y: h * 0.89),
        control1: CGPoint(x: w * 0.14, y: h * 0.64),
        control2: CGPoint(x: w * 0.26, y: h * 0.89)
      )
      path.closeSubpath()
      glints = [
        SpecGlint(x: w * 0.36, y: h * 0.60, rx: w * 0.10, ry: h * 0.085, alpha: 0.96),
        SpecGlint(x: w * 0.58, y: h * 0.26, rx: w * 0.055, ry: h * 0.045, alpha: 0.54),
      ]

    case .heavy:
      // Plump heavy falling drop: smoothly rounded narrowed crown + heavy rounded lower bulb (zero sharp point!)
      path.move(to: CGPoint(x: w * 0.50, y: h * 0.91))
      path.addCurve(
        to: CGPoint(x: w * 0.87, y: h * 0.38),
        control1: CGPoint(x: w * 0.70, y: h * 0.91),
        control2: CGPoint(x: w * 0.88, y: h * 0.60)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.50, y: h * 0.09),
        control1: CGPoint(x: w * 0.86, y: h * 0.18),
        control2: CGPoint(x: w * 0.72, y: h * 0.09)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.13, y: h * 0.38),
        control1: CGPoint(x: w * 0.28, y: h * 0.09),
        control2: CGPoint(x: w * 0.14, y: h * 0.18)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.50, y: h * 0.91),
        control1: CGPoint(x: w * 0.12, y: h * 0.60),
        control2: CGPoint(x: w * 0.30, y: h * 0.91)
      )
      path.closeSubpath()
      glints = [
        SpecGlint(x: w * 0.35, y: h * 0.52, rx: w * 0.105, ry: h * 0.085, alpha: 0.96),
        SpecGlint(x: w * 0.58, y: h * 0.22, rx: w * 0.055, ry: h * 0.045, alpha: 0.54),
      ]
    }

    return renderGlassLiquidSprite(
      width: width,
      height: height,
      path: path,
      specGlints: glints,
      causticCenter: CGPoint(x: w * 0.50, y: h * 0.22),
      causticRadiusX: w * 0.28,
      causticRadiusY: h * 0.18,
      strokeWidth: max(1.1, min(w, h) * 0.020)
    )
  }

  /// Generates true hanging bottom-margin meniscus shapes (flat upper adhesion foot at `y = topY`
  /// in CGContext Y-up, hanging downward toward `y = 0`):
  /// hanging bead -> wide clinging cushion -> swollen sagging bulb -> pinched liquid neck!
  private static func makePendantSprite(width: Int, height: Int, style: PendantStyle) -> CGImage? {
    let w = CGFloat(width)
    let h = CGFloat(height)
    let topY = h * 0.92
    let path = CGMutablePath()
    var glints: [SpecGlint] = []
    var causticRX = w * 0.30
    var causticRY = h * 0.18

    switch style {
    case .bead:
      // True hanging meniscus kissing the bottom lip: broad flat top adhesion, smooth hanging dome below
      path.move(to: CGPoint(x: w * 0.10, y: topY))
      path.addLine(to: CGPoint(x: w * 0.90, y: topY))
      path.addCurve(
        to: CGPoint(x: w * 0.50, y: h * 0.14),
        control1: CGPoint(x: w * 0.98, y: h * 0.52),
        control2: CGPoint(x: w * 0.80, y: h * 0.14)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.10, y: topY),
        control1: CGPoint(x: w * 0.20, y: h * 0.14),
        control2: CGPoint(x: w * 0.02, y: h * 0.52)
      )
      path.closeSubpath()
      causticRX = w * 0.34
      causticRY = h * 0.22
      glints = [
        SpecGlint(x: w * 0.35, y: h * 0.54, rx: w * 0.095, ry: h * 0.095, alpha: 0.96),
        SpecGlint(x: w * 0.62, y: h * 0.28, rx: w * 0.055, ry: h * 0.055, alpha: 0.54),
      ]

    case .wide:
      // Wide coalesced hanging cushion hugging the underside of the card before sagging into a neck
      path.move(to: CGPoint(x: w * 0.06, y: topY))
      path.addLine(to: CGPoint(x: w * 0.94, y: topY))
      path.addCurve(
        to: CGPoint(x: w * 0.52, y: h * 0.12),
        control1: CGPoint(x: w * 0.98, y: h * 0.46),
        control2: CGPoint(x: w * 0.78, y: h * 0.12)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.06, y: topY),
        control1: CGPoint(x: w * 0.24, y: h * 0.12),
        control2: CGPoint(x: w * 0.02, y: h * 0.48)
      )
      path.closeSubpath()
      causticRX = w * 0.38
      causticRY = h * 0.22
      glints = [
        SpecGlint(x: w * 0.30, y: h * 0.52, rx: w * 0.075, ry: h * 0.09, alpha: 0.95),
        SpecGlint(x: w * 0.64, y: h * 0.44, rx: w * 0.055, ry: h * 0.065, alpha: 0.68),
      ]

    case .swollen:
      // Heavy sagging hanging drop beginning to pull downward under gravity
      path.move(to: CGPoint(x: w * 0.12, y: topY))
      path.addLine(to: CGPoint(x: w * 0.88, y: topY))
      path.addCurve(
        to: CGPoint(x: w * 0.84, y: h * 0.38),
        control1: CGPoint(x: w * 0.78, y: h * 0.74),
        control2: CGPoint(x: w * 0.86, y: h * 0.56)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.50, y: h * 0.09),
        control1: CGPoint(x: w * 0.84, y: h * 0.18),
        control2: CGPoint(x: w * 0.72, y: h * 0.09)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.16, y: h * 0.38),
        control1: CGPoint(x: w * 0.28, y: h * 0.09),
        control2: CGPoint(x: w * 0.16, y: h * 0.18)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.12, y: topY),
        control1: CGPoint(x: w * 0.14, y: h * 0.56),
        control2: CGPoint(x: w * 0.22, y: h * 0.74)
      )
      path.closeSubpath()
      causticRX = w * 0.28
      causticRY = h * 0.16
      glints = [
        SpecGlint(x: w * 0.35, y: h * 0.44, rx: w * 0.10, ry: h * 0.085, alpha: 0.96),
        SpecGlint(x: w * 0.58, y: h * 0.22, rx: w * 0.055, ry: h * 0.045, alpha: 0.54),
      ]

    case .necking:
      // Stretched hanging pendant drop with pinched translucent neck right before snapping off!
      path.move(to: CGPoint(x: w * 0.12, y: topY))
      path.addLine(to: CGPoint(x: w * 0.88, y: topY))
      path.addCurve(
        to: CGPoint(x: w * 0.65, y: h * 0.58),
        control1: CGPoint(x: w * 0.74, y: h * 0.82),
        control2: CGPoint(x: w * 0.65, y: h * 0.72)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.86, y: h * 0.30),
        control1: CGPoint(x: w * 0.65, y: h * 0.46),
        control2: CGPoint(x: w * 0.86, y: h * 0.44)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.50, y: h * 0.06),
        control1: CGPoint(x: w * 0.86, y: h * 0.13),
        control2: CGPoint(x: w * 0.72, y: h * 0.06)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.14, y: h * 0.30),
        control1: CGPoint(x: w * 0.28, y: h * 0.06),
        control2: CGPoint(x: w * 0.14, y: h * 0.13)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.35, y: h * 0.58),
        control1: CGPoint(x: w * 0.14, y: h * 0.44),
        control2: CGPoint(x: w * 0.35, y: h * 0.46)
      )
      path.addCurve(
        to: CGPoint(x: w * 0.12, y: topY),
        control1: CGPoint(x: w * 0.35, y: h * 0.72),
        control2: CGPoint(x: w * 0.26, y: h * 0.82)
      )
      path.closeSubpath()
      causticRX = w * 0.28
      causticRY = h * 0.14
      glints = [
        SpecGlint(x: w * 0.35, y: h * 0.36, rx: w * 0.105, ry: h * 0.075, alpha: 0.96),
        SpecGlint(x: w * 0.44, y: h * 0.64, rx: w * 0.045, ry: h * 0.055, alpha: 0.52),
        SpecGlint(x: w * 0.58, y: h * 0.18, rx: w * 0.055, ry: h * 0.040, alpha: 0.55),
      ]
    }

    return renderGlassLiquidSprite(
      width: width,
      height: height,
      path: path,
      specGlints: glints,
      causticCenter: CGPoint(x: w * 0.50, y: h * 0.22),
      causticRadiusX: causticRX,
      causticRadiusY: causticRY,
      strokeWidth: max(1.1, min(w, h) * 0.019)
    )
  }

  // MARK: - Photorealistic 3D Procedural Moon Pipeline

  private struct LunarMare {
    let cx: Double
    let cy: Double
    let rx: Double
    let ry: Double
    let depth: Double
    let angle: Double
  }

  private struct LunarCrater {
    let cx: Double
    let cy: Double
    let radius: Double
    let depth: Double
    let brightEjecta: Double
  }

  private static func currentAstronomicalMoonPhase() -> CGFloat {
    let synodicMonthSec: Double = 29.530588853 * 86400.0
    let refNewMoonSec: Double = 947182440.0 // 2000-01-06 18:14:00 UTC
    let nowSec = Date().timeIntervalSince1970
    let cycles = (nowSec - refNewMoonSec) / synodicMonthSec
    let phase = ((cycles.truncatingRemainder(dividingBy: 1.0)) + 1.0).truncatingRemainder(dividingBy: 1.0)
    return CGFloat(phase)
  }

  private static func moonSprite(forPhase phase: CGFloat) -> CGImage? {
    let bucket = ((Int(round(phase * 24.0)) % 24) + 24) % 24
    if let cached = moonSpriteCache[bucket] {
      return cached
    }
    let quantized = CGFloat(bucket) / 24.0
    if let img = renderPhotorealisticMoon(size: 256, phase: quantized) {
      moonSpriteCache[bucket] = img
      return img
    }
    return nil
  }

  private static func lunarHash2D(_ ix: Int, _ iy: Int) -> Double {
    var n = ix &* 374761393 &+ iy &* 668265263
    n = (n ^ (n >> 13)) &* 1274126177
    return Double((n ^ (n >> 16)) & 0x7fffffff) / 2147483647.0
  }

  private static func lunarValueNoise(_ x: Double, _ y: Double) -> Double {
    let ix = Int(floor(x))
    let iy = Int(floor(y))
    let fx = x - Double(ix)
    let fy = y - Double(iy)
    let ux = fx * fx * (3.0 - 2.0 * fx)
    let uy = fy * fy * (3.0 - 2.0 * fy)
    let a = lunarHash2D(ix, iy)
    let b = lunarHash2D(ix + 1, iy)
    let c = lunarHash2D(ix, iy + 1)
    let d = lunarHash2D(ix + 1, iy + 1)
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
  }

  private static func lunarFbm(_ x: Double, _ y: Double) -> Double {
    var val = 0.0
    var amp = 0.52
    var fx = x
    var fy = y
    for _ in 0..<4 {
      val += amp * lunarValueNoise(fx, fy)
      fx = fx * 2.07 + 13.7
      fy = fy * 2.07 - 9.3
      amp *= 0.48
    }
    return val
  }

  /// Renders a Retina 256x256 3D normal-mapped lunar globe with realistic near-side maria basins,
  /// relief-shaded impact craters + Tycho ejecta rays, dusty Lommel-Seeliger phase illumination,
  /// soft terminator shadows, and subtle blue Earthshine on the unlit hemisphere.
  private static func renderPhotorealisticMoon(size: Int, phase: CGFloat) -> CGImage? {
    let phi = Double(phase) * 2.0 * Double.pi
    let rawLx = sin(phi)
    let rawLy = 0.14
    let rawLz = -cos(phi)
    let lLen = sqrt(rawLx * rawLx + rawLy * rawLy + rawLz * rawLz)
    let lx = rawLx / lLen
    let ly = rawLy / lLen
    let lz = rawLz / lLen

    // Authentic near-side lunar maria (north = +y, east/right = +x)
    let maria: [LunarMare] = [
      LunarMare(cx: -0.26, cy:  0.34, rx: 0.34, ry: 0.30, depth: 0.36, angle: -0.20), // Mare Imbrium
      LunarMare(cx:  0.22, cy:  0.36, rx: 0.22, ry: 0.21, depth: 0.34, angle:  0.15), // Mare Serenitatis
      LunarMare(cx:  0.36, cy:  0.10, rx: 0.26, ry: 0.20, depth: 0.38, angle: -0.35), // Mare Tranquillitatis
      LunarMare(cx:  0.54, cy: -0.06, rx: 0.18, ry: 0.20, depth: 0.30, angle:  0.10), // Mare Foecunditatis
      LunarMare(cx:  0.65, cy:  0.25, rx: 0.11, ry: 0.14, depth: 0.40, angle:  0.08), // Mare Crisium
      LunarMare(cx: -0.54, cy:  0.06, rx: 0.30, ry: 0.42, depth: 0.32, angle:  0.18), // Oceanus Procellarum
      LunarMare(cx: -0.22, cy: -0.28, rx: 0.24, ry: 0.18, depth: 0.28, angle: -0.22), // Mare Nubium
      LunarMare(cx: -0.44, cy: -0.30, rx: 0.14, ry: 0.14, depth: 0.29, angle:  0.00), // Mare Humorum
      LunarMare(cx:  0.02, cy:  0.66, rx: 0.38, ry: 0.10, depth: 0.24, angle:  0.05), // Mare Frigoris
    ]

    // Notable lunar impact craters with subtle 3D rim relief and bright ray systems
    let craters: [LunarCrater] = [
      LunarCrater(cx: -0.14, cy: -0.64, radius: 0.085, depth: 0.72, brightEjecta: 0.34), // Tycho
      LunarCrater(cx: -0.32, cy:  0.14, radius: 0.075, depth: 0.65, brightEjecta: 0.26), // Copernicus
      LunarCrater(cx: -0.56, cy:  0.12, radius: 0.052, depth: 0.55, brightEjecta: 0.20), // Kepler
      LunarCrater(cx: -0.58, cy:  0.34, radius: 0.044, depth: 0.50, brightEjecta: 0.24), // Aristarchus
      LunarCrater(cx: -0.10, cy:  0.58, radius: 0.055, depth: 0.58, brightEjecta: 0.00), // Plato
      LunarCrater(cx:  0.16, cy: -0.52, radius: 0.070, depth: 0.52, brightEjecta: 0.10), // Maurolycus
      LunarCrater(cx: -0.20, cy: -0.78, radius: 0.092, depth: 0.56, brightEjecta: 0.06), // Clavius
      LunarCrater(cx:  0.42, cy: -0.34, radius: 0.058, depth: 0.48, brightEjecta: 0.12), // Petavius
      LunarCrater(cx:  0.04, cy: -0.12, radius: 0.060, depth: 0.44, brightEjecta: 0.08), // Ptolemaeus
      LunarCrater(cx:  0.26, cy:  0.54, radius: 0.046, depth: 0.44, brightEjecta: 0.06), // Aristoteles
      LunarCrater(cx: -0.02, cy:  0.22, radius: 0.042, depth: 0.42, brightEjecta: 0.08), // Archimedes
      LunarCrater(cx:  0.60, cy: -0.26, radius: 0.050, depth: 0.46, brightEjecta: 0.10), // Langrenus
    ]

    let bytesPerRow = size * 4
    var pixels = [UInt8](repeating: 0, count: size * bytesPerRow)
    let invHalf = 2.0 / Double(size)
    let discScale = 1.0 / 0.94 // leave a crisp 3% AA margin around the lunar limb

    for py in 0..<size {
      let sy = (1.0 - (Double(py) + 0.5) * invHalf) * discScale
      for px in 0..<size {
        let sx = ((Double(px) + 0.5) * invHalf - 1.0) * discScale
        let r2 = sx * sx + sy * sy
        if r2 >= 1.04 { continue }

        let r = sqrt(r2)
        // Smooth anti-aliased limb edge
        let edgeAlpha: Double
        if r <= 0.985 {
          edgeAlpha = 1.0
        } else if r >= 1.012 {
          continue
        } else {
          let t = (1.012 - r) / (1.012 - 0.985)
          edgeAlpha = t * t * (3.0 - 2.0 * t)
        }

        let nz = sqrt(max(0.0, 1.0 - min(0.999, r2)))
        let nx = sx
        let ny = sy

        // 1. Multi-scale lunar regolith fBm texture
        let warpX = (lunarFbm(nx * 2.4 + 4.1, ny * 2.4 - 2.3) - 0.5) * 0.14
        let warpY = (lunarFbm(nx * 2.4 - 7.3, ny * 2.4 + 5.7) - 0.5) * 0.14
        let macroNoise = lunarFbm(nx * 3.8 + warpX * 4.0, ny * 3.8 + warpY * 4.0)
        let detailNoise = lunarFbm(nx * 14.0 + 11.2, ny * 14.0 - 6.4)

        var albedo = 0.78 + (macroNoise - 0.5) * 0.14 + (detailNoise - 0.5) * 0.11

        // 2. Dark basalt maria basins
        var mareMask = 0.0
        for m in maria {
          let dx = (nx + warpX) - m.cx
          let dy = (ny + warpY) - m.cy
          let ca = cos(m.angle)
          let sa = sin(m.angle)
          let rx = (dx * ca - dy * sa) / m.rx
          let ry = (dx * sa + dy * ca) / m.ry
          let d2 = rx * rx + ry * ry
          if d2 < 1.35 {
            let fall = max(0.0, 1.0 - d2 / 1.35)
            mareMask = max(mareMask, fall * fall * m.depth)
          }
        }
        albedo -= mareMask * (0.78 + 0.35 * macroNoise)

        // 3. Craters: normal-map rim relief + bowl darkening + bright ejecta halo
        var dnx = (detailNoise - 0.5) * 0.10
        var dny = (macroNoise - 0.5) * 0.08
        for c in craters {
          let dx = nx - c.cx
          let dy = ny - c.cy
          let d = sqrt(dx * dx + dy * dy)
          if d < c.radius * 3.4 {
            let rn = d / c.radius
            if rn < 1.0 {
              // Concave crater bowl + raised inner rim
              let slope = rn * (1.0 - rn) * 2.2 * c.depth
              let invD = 1.0 / max(0.0001, d)
              dnx -= (dx * invD) * slope
              dny -= (dy * invD) * slope
              albedo -= (1.0 - rn * rn) * 0.065 * c.depth
            } else if rn < 1.35 {
              // Outer crater rim bevel
              let rimT = (1.35 - rn) / 0.35
              let invD = 1.0 / max(0.0001, d)
              dnx += (dx * invD) * rimT * 0.32 * c.depth
              dny += (dy * invD) * rimT * 0.32 * c.depth
              albedo += rimT * 0.075 * c.depth
            }
            if c.brightEjecta > 0.0 {
              let angle = atan2(dy, dx)
              let rays = 0.55 + 0.45 * sin(angle * 7.0 + c.cx * 12.0) * cos(angle * 5.0 - c.cy * 9.0)
              let halo = max(0.0, 1.0 - rn / 3.4)
              albedo += halo * halo * rays * c.brightEjecta * 0.42
            }
          }
        }
        albedo = max(0.28, min(0.98, albedo))

        // 4. Perturbed 3D surface normal
        let pnx = nx + dnx
        let pny = ny + dny
        let pnz = nz
        let pnLen = sqrt(pnx * pnx + pny * pny + pnz * pnz)
        let dotL = (pnx * lx + pny * ly + pnz * lz) / pnLen

        // Smooth terminator rolloff + authentic dusty Lommel-Seeliger lunar reflectance
        let litRaw = max(0.0, dotL)
        let terminatorSoft = max(0.0, min(1.0, (dotL + 0.055) / 0.13))
        let lommel = litRaw / (litRaw + nz * 0.42 + 0.08)
        let sunlit = pow(lommel, 0.72) * terminatorSoft * (0.86 + 0.14 * pow(nz, 0.35))

        // Subtle cool-blue Earthshine on the unlit hemisphere + delicate backlit limb near New Moon
        let limbRim = pow(max(0.0, 1.0 - nz), 3.0)
        let earthshine = (0.11 + 0.03 * (1.0 - mareMask)) * (0.72 + 0.28 * nz)
        let newMoonRim = max(0.0, -lz - 0.55) * limbRim * 0.38

        // Warm creamy-silver sunlit regolith + cool slate-blue Earthshine shadow
        let sunR = albedo * sunlit * 1.04
        let sunG = albedo * sunlit * 1.01
        let sunB = albedo * sunlit * 0.94

        let shadeFactor = max(0.0, 1.0 - sunlit * 1.25)
        let esR = albedo * earthshine * 0.62 * shadeFactor + newMoonRim * 0.78
        let esG = albedo * earthshine * 0.78 * shadeFactor + newMoonRim * 0.88
        let esB = albedo * earthshine * 1.08 * shadeFactor + newMoonRim * 1.00

        let outR = min(1.0, sunR + esR)
        let outG = min(1.0, sunG + esG)
        let outB = min(1.0, sunB + esB)

        let idx = py * bytesPerRow + px * 4
        pixels[idx + 0] = UInt8(max(0.0, min(255.0, outR * edgeAlpha * 255.0)))
        pixels[idx + 1] = UInt8(max(0.0, min(255.0, outG * edgeAlpha * 255.0)))
        pixels[idx + 2] = UInt8(max(0.0, min(255.0, outB * edgeAlpha * 255.0)))
        pixels[idx + 3] = UInt8(max(0.0, min(255.0, edgeAlpha * 255.0)))
      }
    }

    let data = Data(pixels)
    guard let provider = CGDataProvider(data: data as CFData) else { return nil }
    return CGImage(
      width: size,
      height: size,
      bitsPerComponent: 8,
      bitsPerPixel: 32,
      bytesPerRow: bytesPerRow,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
      provider: provider,
      decode: nil,
      shouldInterpolate: true,
      intent: .defaultIntent
    )
  }

  // MARK: - Unified Photorealistic 3D Fluffy Snow Sprite Pipeline

  private enum SnowTopStyle { case micro, small, medium, drift, bank }

  private struct SnowSparkle {
    let x: CGFloat
    let y: CGFloat
    let r: CGFloat
    let alpha: CGFloat
  }

  /// Renders ONE seamless 3D volumetric snow puff or coalesced snowdrift resting on a glass rim:
  /// soft cool ambient contact shadow, pure snowy white sunlit crest -> icy glacial-blue shaded
  /// underside lip, soft powdery top highlight puffs, micro ice-crystal sparkles, and velvety rim.
  private static func renderFluffySnowSprite(
    width: Int,
    height: Int,
    path: CGPath,
    crestPuffs: [SpecGlint],
    sparkles: [SnowSparkle]
  ) -> CGImage? {
    let w = CGFloat(width)
    let h = CGFloat(height)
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

    let bbox = path.boundingBoxOfPath

    // 1. Soft cool dark-blue contact shadow anchoring the snow on the frosted glass top lip
    ctx.saveGState()
    ctx.setShadow(
      offset: CGSize(width: 0, height: -max(1.2, h * 0.03)),
      blur: max(3.2, min(w, h) * 0.08),
      color: UIColor(red: 0.04, green: 0.10, blue: 0.22, alpha: 0.44).cgColor
    )
    ctx.addPath(path)
    ctx.setFillColor(UIColor(red: 0.80, green: 0.89, blue: 0.98, alpha: 0.88).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // 2. Clip to the unified snow mound silhouette
    ctx.saveGState()
    ctx.addPath(path)
    ctx.clip()

    // 3. 3D Volumetric snow shading: pure bright white crest -> powdery ice -> cool glacial underside AO
    if let snowGrad = CGGradient(
      colorsSpace: colorSpace,
      colors: [
        UIColor(red: 1.00, green: 1.00, blue: 1.00, alpha: 0.98).cgColor,
        UIColor(red: 0.94, green: 0.97, blue: 1.00, alpha: 0.97).cgColor,
        UIColor(red: 0.80, green: 0.89, blue: 0.97, alpha: 0.95).cgColor,
        UIColor(red: 0.65, green: 0.77, blue: 0.90, alpha: 0.93).cgColor,
      ] as CFArray,
      locations: [0.0, 0.44, 0.78, 1.0]
    ) {
      ctx.drawLinearGradient(
        snowGrad,
        start: CGPoint(x: bbox.midX, y: bbox.maxY),
        end: CGPoint(x: bbox.midX, y: bbox.minY),
        options: []
      )
    }

    // 4. Soft sunlit powdery crest puffs giving pillowy 3D fullness
    for p in crestPuffs {
      if let puffGrad = CGGradient(
        colorsSpace: colorSpace,
        colors: [
          UIColor(white: 1.0, alpha: p.alpha).cgColor,
          UIColor(red: 0.96, green: 0.99, blue: 1.0, alpha: p.alpha * 0.40).cgColor,
          UIColor(white: 1.0, alpha: 0.0).cgColor,
        ] as CFArray,
        locations: [0.0, 0.55, 1.0]
      ) {
        ctx.saveGState()
        ctx.translateBy(x: p.x, y: p.y)
        ctx.scaleBy(x: max(1.0, p.rx), y: max(1.0, p.ry))
        ctx.drawRadialGradient(
          puffGrad,
          startCenter: .zero,
          startRadius: 0,
          endCenter: .zero,
          endRadius: 1.0,
          options: []
        )
        ctx.restoreGState()
      }
    }

    // 5. Crisp micro ice-crystal sparkles glinting on the snow surface
    for sp in sparkles {
      ctx.setFillColor(UIColor(white: 1.0, alpha: sp.alpha).cgColor)
      let r = max(0.8, sp.r)
      ctx.fillEllipse(in: CGRect(x: sp.x - r, y: sp.y - r, width: r * 2.0, height: r * 2.0))
    }

    ctx.restoreGState()

    // 6. Soft velvety frosted edge glow
    ctx.addPath(path)
    ctx.setStrokeColor(UIColor(red: 0.96, green: 0.99, blue: 1.0, alpha: 0.48).cgColor)
    ctx.setLineWidth(max(1.0, min(w, h) * 0.018))
    ctx.strokePath()

    return ctx.makeImage()
  }

  /// Generates ONE continuous seamless snow puff or organic coalesced snowdrift resting on the top rim.
  private static func makeTopSnowSprite(width: Int, height: Int, style: SnowTopStyle, flipX: Bool) -> CGImage? {
    let w = CGFloat(width)
    let h = CGFloat(height)
    let padX = w * 0.08
    let baseY = h * 0.12
    let spanW = w - padX * 2.0
    let maxH = h * 0.76

    func px(_ u: CGFloat) -> CGFloat {
      let uu = flipX ? (1.0 - u) : u
      return padX + uu * spanW
    }
    func py(_ v: CGFloat) -> CGFloat {
      return baseY + v * maxH
    }

    let path = CGMutablePath()
    var puffs: [SpecGlint] = []
    var sparkles: [SnowSparkle] = []

    switch style {
    case .micro:
      path.move(to: CGPoint(x: px(0.12), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.50), y: py(0.92)),
        control1: CGPoint(x: px(0.00), y: py(0.46)),
        control2: CGPoint(x: px(0.18), y: py(0.94))
      )
      path.addCurve(
        to: CGPoint(x: px(0.88), y: py(0.0)),
        control1: CGPoint(x: px(0.82), y: py(0.94)),
        control2: CGPoint(x: px(1.00), y: py(0.46))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.12), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.04)))
      path.closeSubpath()
      puffs = [
        SpecGlint(x: px(0.42), y: py(0.68), rx: w * 0.24, ry: h * 0.20, alpha: 0.72),
      ]
      sparkles = [
        SnowSparkle(x: px(0.38), y: py(0.70), r: w * 0.028, alpha: 0.92),
      ]

    case .small:
      path.move(to: CGPoint(x: px(0.08), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.44), y: py(0.92)),
        control1: CGPoint(x: px(-0.01), y: py(0.42)),
        control2: CGPoint(x: px(0.16), y: py(0.94))
      )
      path.addCurve(
        to: CGPoint(x: px(0.92), y: py(0.0)),
        control1: CGPoint(x: px(0.78), y: py(0.90)),
        control2: CGPoint(x: px(1.01), y: py(0.40))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.08), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.03)))
      path.closeSubpath()
      puffs = [
        SpecGlint(x: px(0.38), y: py(0.66), rx: w * 0.24, ry: h * 0.20, alpha: 0.74),
        SpecGlint(x: px(0.64), y: py(0.56), rx: w * 0.16, ry: h * 0.14, alpha: 0.45),
      ]
      sparkles = [
        SnowSparkle(x: px(0.34), y: py(0.72), r: w * 0.022, alpha: 0.94),
        SnowSparkle(x: px(0.62), y: py(0.58), r: w * 0.018, alpha: 0.80),
      ]

    case .medium:
      // Chunky pillowy snow mound with soft asymmetric peak
      path.move(to: CGPoint(x: px(0.06), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.42), y: py(0.94)),
        control1: CGPoint(x: px(-0.01), y: py(0.46)),
        control2: CGPoint(x: px(0.16), y: py(0.96))
      )
      path.addCurve(
        to: CGPoint(x: px(0.94), y: py(0.0)),
        control1: CGPoint(x: px(0.74), y: py(0.90)),
        control2: CGPoint(x: px(1.01), y: py(0.42))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.06), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.03)))
      path.closeSubpath()
      puffs = [
        SpecGlint(x: px(0.35), y: py(0.68), rx: w * 0.22, ry: h * 0.20, alpha: 0.76),
        SpecGlint(x: px(0.62), y: py(0.58), rx: w * 0.18, ry: h * 0.16, alpha: 0.56),
      ]
      sparkles = [
        SnowSparkle(x: px(0.31), y: py(0.74), r: w * 0.018, alpha: 0.95),
        SnowSparkle(x: px(0.54), y: py(0.66), r: w * 0.015, alpha: 0.85),
        SnowSparkle(x: px(0.72), y: py(0.46), r: w * 0.014, alpha: 0.78),
      ]

    case .drift:
      // Organic coalesced twin-crest wind-sculpted snowdrift (ONE continuous entity!)
      path.move(to: CGPoint(x: px(0.04), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.33), y: py(0.94)),
        control1: CGPoint(x: px(-0.01), y: py(0.48)),
        control2: CGPoint(x: px(0.12), y: py(0.96))
      )
      path.addCurve(
        to: CGPoint(x: px(0.70), y: py(0.80)),
        control1: CGPoint(x: px(0.49), y: py(0.90)),
        control2: CGPoint(x: px(0.58), y: py(0.86))
      )
      path.addCurve(
        to: CGPoint(x: px(0.96), y: py(0.0)),
        control1: CGPoint(x: px(0.86), y: py(0.72)),
        control2: CGPoint(x: px(1.01), y: py(0.38))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.04), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.025)))
      path.closeSubpath()
      puffs = [
        SpecGlint(x: px(0.28), y: py(0.68), rx: w * 0.18, ry: h * 0.20, alpha: 0.78),
        SpecGlint(x: px(0.66), y: py(0.58), rx: w * 0.16, ry: h * 0.17, alpha: 0.66),
      ]
      sparkles = [
        SnowSparkle(x: px(0.24), y: py(0.74), r: w * 0.014, alpha: 0.95),
        SnowSparkle(x: px(0.46), y: py(0.66), r: w * 0.012, alpha: 0.82),
        SnowSparkle(x: px(0.68), y: py(0.62), r: w * 0.013, alpha: 0.90),
        SnowSparkle(x: px(0.82), y: py(0.44), r: w * 0.011, alpha: 0.74),
      ]

    case .bank:
      // Lush wide uneven snow pillow with natural undulating wind-drifted height
      path.move(to: CGPoint(x: px(0.03), y: py(0.0)))
      path.addCurve(
        to: CGPoint(x: px(0.26), y: py(0.92)),
        control1: CGPoint(x: px(-0.01), y: py(0.50)),
        control2: CGPoint(x: px(0.09), y: py(0.95))
      )
      path.addCurve(
        to: CGPoint(x: px(0.56), y: py(0.78)),
        control1: CGPoint(x: px(0.40), y: py(0.88)),
        control2: CGPoint(x: px(0.46), y: py(0.76))
      )
      path.addCurve(
        to: CGPoint(x: px(0.79), y: py(0.88)),
        control1: CGPoint(x: px(0.66), y: py(0.80)),
        control2: CGPoint(x: px(0.72), y: py(0.90))
      )
      path.addCurve(
        to: CGPoint(x: px(0.97), y: py(0.0)),
        control1: CGPoint(x: px(0.90), y: py(0.84)),
        control2: CGPoint(x: px(1.01), y: py(0.44))
      )
      path.addQuadCurve(to: CGPoint(x: px(0.03), y: py(0.0)), control: CGPoint(x: px(0.50), y: py(-0.025)))
      path.closeSubpath()
      puffs = [
        SpecGlint(x: px(0.23), y: py(0.66), rx: w * 0.14, ry: h * 0.20, alpha: 0.78),
        SpecGlint(x: px(0.52), y: py(0.56), rx: w * 0.14, ry: h * 0.16, alpha: 0.58),
        SpecGlint(x: px(0.77), y: py(0.64), rx: w * 0.14, ry: h * 0.19, alpha: 0.74),
      ]
      sparkles = [
        SnowSparkle(x: px(0.19), y: py(0.72), r: w * 0.011, alpha: 0.94),
        SnowSparkle(x: px(0.36), y: py(0.64), r: w * 0.010, alpha: 0.82),
        SnowSparkle(x: px(0.56), y: py(0.58), r: w * 0.010, alpha: 0.80),
        SnowSparkle(x: px(0.76), y: py(0.68), r: w * 0.011, alpha: 0.92),
        SnowSparkle(x: px(0.88), y: py(0.46), r: w * 0.009, alpha: 0.76),
      ]
    }

    return renderFluffySnowSprite(
      width: width,
      height: height,
      path: path,
      crestPuffs: puffs,
      sparkles: sparkles
    )
  }

  /// Generates realistic falling snowflakes by mass:
  /// - `.small`: crisp powdery snow grain with soft glow
  /// - `.medium`: delicate 6-axis crystalline downy snowflake
  /// - `.heavy`: irregular multi-lobe heavy wet-snow clump ("chicco grande" / fioccone)
  private static func makeFallingSnowSprite(size: Int, style: FallingStyle) -> CGImage? {
    let s = CGFloat(size)
    let half = s * 0.5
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

    func drawSoftPuff(cx: CGFloat, cy: CGFloat, radius: CGFloat, coreAlpha: CGFloat, blueTint: CGFloat) {
      guard let grad = CGGradient(
        colorsSpace: colorSpace,
        colors: [
          UIColor(red: 1.0 - blueTint * 0.04, green: 1.0 - blueTint * 0.01, blue: 1.0, alpha: coreAlpha).cgColor,
          UIColor(red: 0.90, green: 0.95, blue: 1.0, alpha: coreAlpha * 0.55).cgColor,
          UIColor(red: 0.86, green: 0.93, blue: 1.0, alpha: 0.0).cgColor,
        ] as CFArray,
        locations: [0.0, 0.52, 1.0]
      ) else { return }
      ctx.drawRadialGradient(
        grad,
        startCenter: CGPoint(x: cx, y: cy),
        startRadius: 0,
        endCenter: CGPoint(x: cx, y: cy),
        endRadius: radius,
        options: []
      )
    }

    switch style {
    case .small:
      drawSoftPuff(cx: half, cy: half, radius: half * 0.88, coreAlpha: 0.98, blueTint: 0.2)
      ctx.setFillColor(UIColor(white: 1.0, alpha: 0.96).cgColor)
      let cr = s * 0.16
      ctx.fillEllipse(in: CGRect(x: half - cr, y: half - cr, width: cr * 2, height: cr * 2))

    case .medium:
      // Soft downy core + 6 delicate crystalline branches
      drawSoftPuff(cx: half, cy: half, radius: half * 0.82, coreAlpha: 0.72, blueTint: 0.4)
      ctx.setStrokeColor(UIColor(red: 0.96, green: 0.99, blue: 1.0, alpha: 0.94).cgColor)
      ctx.setLineCap(.round)
      ctx.setLineWidth(max(1.4, s * 0.055))
      let armLen = half * 0.74
      for i in 0..<6 {
        let ang = CGFloat(i) * (.pi / 3.0)
        let cosA = cos(ang)
        let sinA = sin(ang)
        ctx.move(to: CGPoint(x: half, y: half))
        ctx.addLine(to: CGPoint(x: half + cosA * armLen, y: half + sinA * armLen))
        // Subtle twin crystal dendrites along each arm
        let bx = half + cosA * armLen * 0.58
        let by = half + sinA * armLen * 0.58
        let br = armLen * 0.28
        for sign in [-1.0 as CGFloat, 1.0 as CGFloat] {
          let ba = ang + sign * 0.62
          ctx.move(to: CGPoint(x: bx, y: by))
          ctx.addLine(to: CGPoint(x: bx + cos(ba) * br, y: by + sin(ba) * br))
        }
      }
      ctx.strokePath()
      drawSoftPuff(cx: half, cy: half, radius: half * 0.34, coreAlpha: 0.98, blueTint: 0.0)

    case .heavy:
      // Lush irregular multi-lobe heavy wet-snow clump (cluster of fused fluffy flakes!)
      let lobes: [SpecGlint] = [
        SpecGlint(x: half,             y: half,             rx: half * 0.54, ry: half * 0.54, alpha: 0.96),
        SpecGlint(x: half - s * 0.17,  y: half + s * 0.08,  rx: half * 0.42, ry: half * 0.42, alpha: 0.92),
        SpecGlint(x: half + s * 0.16,  y: half + s * 0.06,  rx: half * 0.44, ry: half * 0.44, alpha: 0.90),
        SpecGlint(x: half - s * 0.05,  y: half - s * 0.16,  rx: half * 0.40, ry: half * 0.40, alpha: 0.88),
        SpecGlint(x: half + s * 0.10,  y: half - s * 0.13,  rx: half * 0.34, ry: half * 0.34, alpha: 0.85),
        SpecGlint(x: half - s * 0.04,  y: half + s * 0.17,  rx: half * 0.36, ry: half * 0.36, alpha: 0.94),
      ]
      for lobe in lobes {
        drawSoftPuff(cx: lobe.x, cy: lobe.y, radius: lobe.rx, coreAlpha: lobe.alpha, blueTint: 0.3)
      }
      // Subtle bright icy center highlight
      drawSoftPuff(cx: half - s * 0.06, cy: half + s * 0.08, radius: half * 0.32, coreAlpha: 0.98, blueTint: 0.0)
    }

    return ctx.makeImage()
  }

  // MARK: - General Particle Sprites

  private static func makeTintedRadialSprite(
    size: Int,
    r: CGFloat,
    g: CGFloat,
    b: CGFloat,
    innerAlpha: CGFloat,
    falloffPower: CGFloat
  ) -> CGImage? {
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

    let steps = 10
    var colors: [CGColor] = []
    var locations: [CGFloat] = []
    for i in 0...steps {
      let t = CGFloat(i) / CGFloat(steps)
      let a = innerAlpha * pow(max(0, 1.0 - t), falloffPower)
      colors.append(UIColor(red: r, green: g, blue: b, alpha: a).cgColor)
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

  private static func makeRadialSprite(size: Int, innerAlpha: CGFloat, falloffPower: CGFloat) -> CGImage? {
    return makeTintedRadialSprite(
      size: size,
      r: 1.0,
      g: 1.0,
      b: 1.0,
      innerAlpha: innerAlpha,
      falloffPower: falloffPower
    )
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
}
